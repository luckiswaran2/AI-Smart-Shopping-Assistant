const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const money = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value) || 0);
const uid = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c]);
const normalize = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

const catalog = [
  { barcode:"8901719123456", name:"Fresh Milk 1L", category:"Dairy", price:68, mrp:72, icon:"🥛", alternatives:[{name:"Green Farm Milk",price:62},{name:"A2 Daily Milk",price:65}] },
  { barcode:"8901058891234", name:"Whole Wheat Bread", category:"Bakery", price:42, mrp:48, icon:"🍞", alternatives:[{name:"Daily Bread",price:38},{name:"Brown Harvest",price:40}] },
  { barcode:"8908001153025", name:"Basmati Rice 5kg", category:"Groceries", price:520, mrp:590, icon:"🍚", alternatives:[{name:"India Gate Basmati",price:495},{name:"Kaveri Gold Rice",price:480}] },
  { barcode:"8906036012345", name:"Cold Pressed Olive Oil", category:"Pantry", price:460, mrp:520, icon:"🫒", alternatives:[{name:"SunPure Oil",price:399},{name:"Kitchen Choice Oil",price:420}] },
  { barcode:"8901725012348", name:"Chocolate Cookies", category:"Snacks", price:95, mrp:110, icon:"🍪", alternatives:[{name:"BiteRight Cookies",price:78},{name:"NutriBites",price:84}] },
  { barcode:"8904360601232", name:"Orange Juice 1L", category:"Beverages", price:120, mrp:140, icon:"🍊", alternatives:[{name:"Fresh Day Juice",price:105},{name:"Citrus Pure",price:110}] }
];

const defaults = {
  budget: 0,
  items: [],
  cart: [],
  history: [],
  reminders: [],
  user: null,
  settings: { notifications:false, smartTips:true }
};

let state = structuredClone(defaults);
let apiSession = localStorage.getItem("smartcart-session") || "";
let editingItemId = null;
let editingReminderId = null;
let activeScannerMode = "lookup";
let cameraStream = null;
let barcodeTimer = null;

function save() {
  updateNavCounts();
  if (!apiSession) return;
  fetch("/api/state", {
    method:"PUT",
    headers:{ "Content-Type":"application/json", "Authorization":`Bearer ${apiSession}` },
    body:JSON.stringify(state),
  }).catch(() => toast("Could not save data to the server","error"));
}

async function loadBackendState() {
  if (!apiSession) return;
  try {
    const response = await fetch("/api/state", { headers:{ Authorization:`Bearer ${apiSession}` } });
    if (!response.ok) throw new Error("Session expired");
    const saved = await response.json();
    state = { ...structuredClone(defaults), ...saved };
    updateNavCounts();
    renderCurrentPage();
  } catch {
    apiSession = "";
    localStorage.removeItem("smartcart-session");
    state = structuredClone(defaults);
    state.user = null;
    renderUser();
  }
}
function totalOf(items = state.items) { return items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0); }
function cartTotal() { return state.cart.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0); }
function getDuplicates(items = state.items) {
  const seen = new Set(), duplicates = [];
  items.forEach(item => {
    const key = item.barcode ? `b:${normalize(item.barcode)}` : `n:${normalize(item.name)}`;
    if (seen.has(key)) duplicates.push(item); else seen.add(key);
  });
  return duplicates;
}

function toast(message, type = "") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  $("#toast-region").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("smartcart-theme", theme);
  $("#theme-icon").textContent = theme === "dark" ? "☾" : "☼";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#071329" : "#f4f7fb");
}

function updateNavCounts() {
  $("#nav-cart-count").textContent = state.items.reduce((n, i) => n + Number(i.quantity), 0);
  $("#nav-reminder-count").textContent = state.reminders.filter(r => !r.done).length;
}

function renderUser() {
  const area = $("#user-area");
  if (state.user) {
    const initial = escapeHtml(state.user.name?.charAt(0)?.toUpperCase() || "U");
    area.innerHTML = `${state.user.picture ? `<img class="user-avatar" src="${escapeHtml(state.user.picture)}" alt="">` : `<span class="user-avatar">${initial}</span>`}
      <div class="user-copy"><strong>${escapeHtml(state.user.name)}</strong><span>${escapeHtml(state.user.email)}</span></div>
      <button type="button" class="icon-btn" id="sign-out">Sign out</button>`;
    $("#sign-out").addEventListener("click", () => {
      if (window.google?.accounts?.id) window.google.accounts.id.disableAutoSelect();
      if (apiSession) fetch("/api/auth/logout",{method:"POST",headers:{Authorization:`Bearer ${apiSession}`}}).catch(()=>{});
      localStorage.removeItem("smartcart-session");
      apiSession = "";
      state.user = null;
      state = structuredClone(defaults);
      save();
      renderUser();
      toast("Signed out");
    });
  } else {
    area.innerHTML = `<div id="google-login"><button type="button" class="auth-button" id="google-config-button" disabled>Google sign-in</button></div>`;
    const clientId = getGoogleClientId();
    if (!clientId) {
      const button = $("#google-config-button");
      button.textContent = "Configure Google sign-in";
      button.disabled = false;
      button.addEventListener("click", () => navigate("settings"));
    }
    initGoogleAuth();
  }
}

function getGoogleClientId() {
  return document.querySelector('meta[name="google-client-id"]')?.content.trim()
    || document.body.dataset.googleClientId?.trim()
    || "";
}

function initGoogleAuth(targetId = "google-login") {
  if (!window.google?.accounts?.id) return;
  const clientId = getGoogleClientId();
  if (!clientId) return;
  const login = $(`#${targetId}`);
  if (!login) return;
  login.innerHTML = "";
  window.google.accounts.id.initialize({
    client_id: clientId,
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: response => {
      try {
        const payload = JSON.parse(atob(response.credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        if (!payload.email) throw new Error("Google profile has no email");
        fetch("/api/auth/google", {
          method:"POST",
          headers:{ "Content-Type":"application/json" },
          body:JSON.stringify({ credential:response.credential }),
        }).then(res => res.json()).then(auth => {
          if (auth.error) throw new Error(auth.error);
          apiSession = auth.token;
          localStorage.setItem("smartcart-session", apiSession);
          state.user = auth.user;
          loadBackendState();
          renderUser();
          toast("Google account signed in","success");
        }).catch(error => toast(error.message || "Google sign-in could not be completed","error"));
      } catch { toast("Google sign-in could not be completed", "error"); }
    }
  });
  window.google.accounts.id.renderButton(login, { theme: document.documentElement.dataset.theme === "dark" ? "filled_black" : "outline", size:"medium", shape:"pill", text:"signin_with", width:230 });
}

function pageHeading(title, subtitle, action = "") {
  return `<div class="page-heading"><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div>${action}</div>`;
}

function renderDashboard() {
  const spent = totalOf();
  const remaining = state.budget - spent;
  const percent = state.budget ? Math.min((spent / state.budget) * 100, 100) : 0;
  const level = remaining < 0 ? "danger" : percent >= 80 ? "warning" : "";
  const forecast = predictBudget();
  const duplicates = getDuplicates();
  const recent = state.history.slice(0, 3);
  const reminder = state.reminders.find(r => !r.done);
  $("#view-root").innerHTML = `
    ${pageHeading(state.user ? `Good morning, ${escapeHtml(state.user.name.split(" ")[0])}` : "Good morning", "Here’s a clear view of today’s shopping plan.", `<button class="primary-button" data-navigate="shopping-list">+ Add a product</button>`)}
    <section class="kpi-grid">
      ${kpi("Shopping budget", money(state.budget), "Monthly trip limit", "₹")}
      ${kpi("Total amount spent", money(spent), `${state.items.length} active items`, "◷", spent > state.budget ? "danger" : "")}
      ${kpi("Remaining balance", money(remaining), remaining >= 0 ? "Available to spend" : "Over budget", "↗", remaining >= 0 ? "positive" : "danger")}
      ${kpi("Budget predictor", money(forecast.expected), forecast.expected <= state.budget ? "Trip is on track" : "May exceed budget", "✦", forecast.expected <= state.budget ? "positive" : "warning")}
    </section>
    <section class="dashboard-grid">
      <div class="card"><div class="card-header"><h2>Shopping budget</h2><button class="text-button" data-navigate="budget">View details</button></div>
        <div class="budget-content"><div class="budget-row"><span>${percent.toFixed(0)}% of budget used</span><strong>${money(spent)} <span style="color:var(--muted);font-weight:500">/ ${money(state.budget)}</span></strong></div>
          <div class="progress-track"><div class="progress-bar ${level}" style="width:${percent}%"></div></div>
          <div class="budget-alert ${level}"><span>${level === "danger" ? "!" : "✓"}</span><span>${level === "danger" ? `You are ${money(Math.abs(remaining))} over budget.` : level === "warning" ? "You’re near your shopping limit." : "You have plenty of room for smart purchases."}</span></div>
        </div>
      </div>
      <div class="card"><div class="card-header"><h2>Smart highlights</h2><button class="text-button" data-navigate="suggestions">Explore</button></div>
        <div class="feed">
          ${feedItem("✦","Duplicate check", duplicates.length ? `${duplicates.length} duplicate product${duplicates.length > 1 ? "s" : ""} found` : "No duplicate products found")}
          ${feedItem("♧","Next reminder", reminder ? `${escapeHtml(reminder.name)} · ${formatReminderDate(reminder.date)}` : "No upcoming reminders")}
          ${feedItem("₹","Saving opportunity", `${duplicates.length ? "Review duplicates" : "Compare alternatives"} before checkout`)}
        </div>
      </div>
      <div class="card"><div class="card-header"><h2>Recent activity</h2><button class="text-button" data-navigate="history">View history</button></div>
        <div class="feed">${recent.length ? recent.map(h => feedItem("✓", h.name || "Shopping checkout", `${h.items} items · ${money(h.total)}`, h.date)).join("") : feedItem("↗","No purchases yet","Complete a scan-and-pay checkout to add one")}</div>
      </div>
    </section>`;
}
function kpi(label, value, meta, icon, color = "") { return `<div class="card kpi-card"><div class="kpi-top"><span>${label}</span><span class="kpi-icon">${icon}</span></div><div class="kpi-value ${color}">${value}</div><div class="kpi-meta">${meta}</div></div>`; }
function feedItem(icon, title, text, time = "") { return `<div class="feed-item"><div class="feed-dot">${icon}</div><div class="feed-copy"><strong>${title}</strong><p>${text}</p>${time ? `<time>${formatReminderDate(time)}</time>` : ""}</div></div>`; }

function renderShoppingList() {
  $("#view-root").innerHTML = `
    ${pageHeading("My shopping list", "Plan products, quantities, and item costs.", `<button class="primary-button" id="open-add-product">+ Add product</button>`)}
    <div class="card">
      <div class="toolbar" style="padding:14px 14px 0"><div class="search-box"><input id="product-search" type="search" placeholder="Search products"></div><button class="primary-button" id="open-add-product-2">Add product</button></div>
      <div class="table-wrap">${state.items.length ? `<table class="data-table"><thead><tr><th>Product</th><th>Category</th><th>Unit price</th><th>Qty</th><th>Subtotal</th><th>Barcode</th><th></th></tr></thead><tbody id="product-tbody">${state.items.map(productRow).join("")}</tbody></table>` : emptyState("Your shopping list is empty","Add a product to start planning.")}</div>
    </div>`;
  $("#open-add-product").addEventListener("click", openProductModal);
  $("#open-add-product-2").addEventListener("click", openProductModal);
  $("#product-search").addEventListener("input", e => {
    const query = normalize(e.target.value);
    $$("#product-tbody tr").forEach(row => row.hidden = query && !normalize(row.textContent).includes(query));
  });
  bindProductActions();
}
function productRow(item) {
  return `<tr><td><div class="product-cell"><span class="product-avatar">${escapeHtml(item.name.charAt(0).toUpperCase())}</span><strong>${escapeHtml(item.name)}</strong></div></td><td>${escapeHtml(item.category || "General")}</td><td>${money(item.price)}</td><td>${Number(item.quantity)}</td><td><strong>${money(item.price * item.quantity)}</strong></td><td>${escapeHtml(item.barcode || "—")}</td><td><div class="table-actions"><button data-edit-item="${item.id}" title="Edit">✎</button><button data-delete-item="${item.id}" title="Delete">⌫</button></div></td></tr>`;
}
function emptyState(title, text) { return `<div class="empty-state"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`; }
function bindProductActions() {
  $$("[data-edit-item]").forEach(b => b.addEventListener("click", () => openProductModal(state.items.find(i => i.id === b.dataset.editItem))));
  $$("[data-delete-item]").forEach(b => b.addEventListener("click", () => {
    if (!confirm("Delete this product?")) return;
    state.items = state.items.filter(i => i.id !== b.dataset.deleteItem); save(); renderShoppingList(); renderCurrentPage();
  }));
}
function openProductModal(item = null) {
  editingItemId = item?.id || null;
  const modal = document.createElement("div");
  modal.className = "modal-backdrop";
  modal.innerHTML = `<div class="card modal"><div class="card-header"><h2>${item ? "Edit product" : "Add product"}</h2><button class="text-button" id="close-modal">Close</button></div><form id="product-form" class="form-grid">
    <div class="field"><label>Product name</label><input name="name" required maxlength="80" value="${escapeHtml(item?.name || "")}" placeholder="e.g. Fresh Milk 1L"></div>
    <div class="field"><label>Category</label><select name="category"><option>General</option>${["Dairy","Bakery","Groceries","Pantry","Snacks","Beverages"].map(c => `<option ${item?.category === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
    <div class="field"><label>Unit price (₹)</label><input name="price" type="number" min="0.01" step="0.01" required value="${item?.price || ""}" placeholder="68"></div>
    <div class="field"><label>Quantity</label><input name="quantity" type="number" min="1" step="1" required value="${item?.quantity || 1}"></div>
    <div class="field"><label>Barcode (optional)</label><input name="barcode" inputmode="numeric" value="${escapeHtml(item?.barcode || "")}" placeholder="890..."></div>
  </form><div class="modal-footer"><button class="icon-btn" id="cancel-modal">Cancel</button><button class="primary-button" id="save-product">${item ? "Save changes" : "Add product"}</button></div></div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  $("#close-modal", modal).addEventListener("click", close); $("#cancel-modal", modal).addEventListener("click", close);
  modal.addEventListener("click", e => { if (e.target === modal) close(); });
  $("#save-product", modal).addEventListener("click", () => {
    const form = $("#product-form", modal);
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    const price = Number(data.price), quantity = Number(data.quantity);
    if (price <= 0 || quantity <= 0) { toast("Enter a valid price and quantity","error"); return; }
    if (editingItemId) Object.assign(state.items.find(i => i.id === editingItemId), { name:data.name.trim(), price, quantity, category:data.category, barcode:data.barcode.trim() });
    else state.items.push({ id:uid(), name:data.name.trim(), price, quantity, category:data.category, barcode:data.barcode.trim() });
    save(); close(); renderShoppingList(); renderCurrentPage(); toast(editingItemId ? "Product updated":"Product added","success");
  });
}

function predictBudget() {
  const current = totalOf();
  const past = state.history.length ? state.history.reduce((sum, h) => sum + h.total, 0) / state.history.length : current * 0.9;
  const cart = cartTotal();
  const expected = Math.round((current * 0.62 + past * 0.38 + cart) * 100) / 100;
  return { expected, safe: Math.max(state.budget - expected, 0) };
}

function renderScanner() {
  $("#view-root").innerHTML = `
    ${pageHeading("Barcode scanner & pay","Scan products, compare prices, and complete a sample checkout.","")}
    <div class="scanner-layout">
      <div class="card scanner-panel"><div class="mode-tabs"><button class="mode-tab ${activeScannerMode === "lookup" ? "active":""}" data-mode="lookup">Price lookup</button><button class="mode-tab ${activeScannerMode === "cart" ? "active":""}" data-mode="cart">Scan to cart</button></div>
        <div class="camera-box" id="camera-box"><div><strong>Camera ready</strong><p>Allow camera access or use a sample barcode</p><button class="icon-btn" id="start-camera">Start camera</button></div></div>
        <div class="barcode-samples"><span style="font-size:10px;color:var(--muted);width:100%">SAMPLE BARCODES</span>${catalog.map(p => `<button data-barcode="${p.barcode}">${escapeHtml(p.name)}</button>`).join("")}</div>
        <div class="field" style="margin-top:12px"><label>Manual barcode</label><div style="display:flex;gap:8px"><input id="manual-barcode" inputmode="numeric" placeholder="Enter barcode"><button class="primary-button" id="lookup-barcode">Lookup</button></div></div>
      </div>
      <div class="card" id="scanner-result">${scannerPlaceholder()}</div>
    </div>`;
  $$(".mode-tab").forEach(tab => tab.addEventListener("click", () => { activeScannerMode = tab.dataset.mode; renderScanner(); }));
  $("#start-camera").addEventListener("click", startCamera);
  $$("[data-barcode]").forEach(btn => btn.addEventListener("click", () => lookupBarcode(btn.dataset.barcode)));
  $("#lookup-barcode").addEventListener("click", () => lookupBarcode($("#manual-barcode").value.trim()));
  if (state.cart.length) renderCartPanel();
}
function scannerPlaceholder() {
  return `<div class="empty-state" style="min-height:310px;display:grid;place-content:center"><strong>Scan or select a product</strong><span>Market and alternative pricing will appear here.</span></div>`;
}
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { toast("Camera is not available in this browser","error"); return; }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:"environment" } });
    $("#camera-box").innerHTML = `<video id="camera-video" autoplay muted playsinline></video>`;
    $("#camera-video").srcObject = cameraStream;
    if ("BarcodeDetector" in window) {
      const detector = new BarcodeDetector({ formats:["ean_13","ean_8","code_128","qr_code"] });
      const video = $("#camera-video");
      const scan = async () => {
        if (!cameraStream) return;
        try { const codes = await detector.detect(video); if (codes.length) lookupBarcode(codes[0].rawValue); }
        catch {}
        barcodeTimer = setTimeout(scan, 700);
      };
      scan();
    } else toast("Camera started; select a sample barcode for reliable testing","success");
  } catch { toast("Camera permission was denied","error"); }
}
function lookupBarcode(code) {
  const product = catalog.find(p => p.barcode === code);
  if (!product) { $("#scanner-result").innerHTML = `<div class="empty-state" style="min-height:310px;display:grid;place-content:center"><strong>Barcode not found</strong><span>Try one of the sample products below.</span></div>`; toast("Unknown barcode","error"); return; }
  if (activeScannerMode === "cart") {
    const existing = state.cart.find(i => i.barcode === product.barcode);
    if (existing) existing.quantity++; else state.cart.push({ id:uid(), name:product.name, price:product.price, quantity:1, category:product.category, barcode:product.barcode, icon:product.icon });
    save(); renderCartPanel(); toast(`${product.name} added to cart`,"success");
  } else renderLookupPanel(product);
}
function renderLookupPanel(p) {
  $("#scanner-result").innerHTML = `<div class="product-lookup"><div class="lookup-product"><div class="lookup-image">${p.icon}</div><div class="lookup-copy"><h2>${escapeHtml(p.name)}</h2><p>${escapeHtml(p.category)} · Barcode ${p.barcode}</p></div></div>
    <div class="price-row"><div class="price-box"><span>Shelf price</span><strong>${money(p.price)}</strong></div><div class="price-box"><span>MRP / avg.</span><strong>${money(p.mrp)}</strong></div><div class="price-box"><span>You save</span><strong class="positive">${money(p.mrp-p.price)}</strong></div></div>
    <div class="alternatives"><div class="card-header" style="padding:0;border:0;height:38px"><h2>Cheaper alternatives</h2></div>${p.alternatives.map(a => `<div class="alternative"><span>${escapeHtml(a.name)}</span><strong>${money(a.price)} <button class="text-button" data-alt-name="${escapeHtml(a.name)}" data-alt-price="${a.price}" data-alt-category="${p.category}">Add</button></strong></div>`).join("")}</div></div>`;
  $$("[data-alt-name]").forEach(btn => btn.addEventListener("click", () => {
    const item = { id:uid(), name:btn.dataset.altName, price:Number(btn.dataset.altPrice), quantity:1, category:btn.dataset.altCategory, barcode:"" };
    state.items.push(item); save(); renderLookupPanel(p); renderCurrentPage(); toast("Alternative added to shopping list","success");
  }));
}
function renderCartPanel() {
  $("#scanner-result").innerHTML = `<div class="card-header"><h2>Active scan cart</h2><button class="text-button" id="clear-cart">Clear</button></div>
    <div class="cart-list">${state.cart.length ? state.cart.map(item => `<div class="cart-item"><span class="product-avatar">${escapeHtml(item.name.charAt(0))}</span><div><strong style="font-size:12px">${escapeHtml(item.name)}</strong><div style="color:var(--muted);font-size:10px">${money(item.price)}</div></div><div class="qty-control"><button data-cart-minus="${item.id}">−</button><strong>${item.quantity}</strong><button data-cart-plus="${item.id}">+</button></div></div>`).join("") : emptyState("Cart is empty","Scan a sample product.")}</div>
    <div class="checkout-bar"><span>Total<br><strong>${money(cartTotal())}</strong></span><button class="primary-button" id="pay-now" ${state.cart.length ? "" : "disabled"}>Pay now</button></div>`;
  $("#clear-cart")?.addEventListener("click", () => { state.cart=[]; save(); renderCartPanel(); });
  $$("[data-cart-plus]").forEach(b => b.addEventListener("click", () => { state.cart.find(i=>i.id===b.dataset.cartPlus).quantity++; save(); renderCartPanel(); }));
  $$("[data-cart-minus]").forEach(b => b.addEventListener("click", () => { const i=state.cart.find(i=>i.id===b.dataset.cartMinus); i.quantity--; if(i.quantity<=0)state.cart=state.cart.filter(x=>x.id!==i.id); save(); renderCartPanel(); }));
  $("#pay-now")?.addEventListener("click", () => {
    if (!state.cart.length) return;
    const total = cartTotal();
    state.history.unshift({ id:uid(), name:"Barcode checkout", date:new Date().toISOString(), total, items:state.cart.reduce((n,i)=>n+Number(i.quantity),0), products:structuredClone(state.cart) });
    state.cart.forEach(scanned => {
      const existing = state.items.find(i => i.barcode && i.barcode === scanned.barcode);
      if (existing) existing.quantity += scanned.quantity; else state.items.push({ ...scanned, id:uid() });
    });
    state.cart=[]; save(); renderCartPanel(); toast(`Payment complete · ${money(total)} recorded`,`success`);
  });
}

function renderBudget() {
  const spent=totalOf(), remaining=state.budget-spent, percent=state.budget ? Math.min(spent/state.budget*100,100):0, forecast=predictBudget();
  $("#view-root").innerHTML = `${pageHeading("Budget & predictor","Set limits and forecast this shopping trip.","")}
    <div class="budget-layout"><div class="card"><div class="card-header"><h2>Shopping budget</h2></div><div class="budget-facts">
      <div class="field"><label>Monthly budget (₹)</label><input id="budget-input" type="number" min="1" step="1" value="${state.budget}"></div>
      <button class="primary-button" id="save-budget" style="width:100%;margin-top:12px">Update budget</button>
      <div class="budget-fact"><span>Spent</span><strong>${money(spent)}</strong></div><div class="budget-fact"><span>Remaining</span><strong class="${remaining>=0?"positive":"danger"}">${money(remaining)}</strong></div>
    </div></div>
    <div class="card"><div class="card-header"><h2>Budget predictor</h2><span class="history-badge">${forecast.expected<=state.budget?"ON TRACK":"AT RISK"}</span></div>
      <div class="predictor-ring" style="--ring:${Math.min(forecast.expected/state.budget*100,100)}%"><div><strong>${money(forecast.expected)}</strong><span>estimated trip spend</span></div></div>
      <div class="budget-facts"><div class="budget-fact"><span>Safe spend remaining</span><strong class="${forecast.safe?"positive":""}">${money(forecast.safe)}</strong></div><div class="budget-fact"><span>Items in shopping list</span><strong>${state.items.length}</strong></div><div class="budget-fact"><span>Average item cost</span><strong>${money(state.items.length?spent/state.items.length:0)}</strong></div><div class="budget-fact"><span>Budget used</span><strong>${percent.toFixed(0)}%</strong></div></div>
    </div></div>`;
  $("#save-budget").addEventListener("click", () => { const value=Number($("#budget-input").value); if(value<=0){toast("Budget must be greater than zero","error");return;} state.budget=value;save();renderBudget();renderCurrentPage();toast("Shopping budget updated","success"); });
}

function renderSuggestions() {
  const duplicates=getDuplicates(), spent=totalOf();
  const alternatives=[];
  state.items.forEach(item => { const p=catalog.find(p=>p.barcode===item.barcode); if(p) p.alternatives.forEach(a=>alternatives.push({...a,for:item.name})); });
  $("#view-root").innerHTML = `${pageHeading("AI shopping suggestions","Client-side recommendations based on your list and sample product data.","")}
    <div class="suggestion-grid">
      <div class="card suggestion-card"><span class="kpi-icon">◫</span><h3>Duplicate detection</h3><p>${duplicates.length ? `${duplicates.length} duplicate product(s) may be in your list.` : "No duplicate products detected."}</p><ul>${duplicates.length ? duplicates.map(d=>`<li>${escapeHtml(d.name)}</li>`).join("") : "<li>Your list has normalized unique names.</li>"}</ul></div>
      <div class="card suggestion-card"><span class="kpi-icon">₹</span><h3>Cheaper alternatives</h3><p>${alternatives.length ? "Sample alternatives could reduce your estimated total." : "Scan or add catalog products to find alternatives."}</p><ul>${alternatives.slice(0,4).map(a=>`<li>${escapeHtml(a.name)} — ${money(a.price)}</li>`).join("")}</ul></div>
      <div class="card suggestion-card"><span class="kpi-icon">✦</span><h3>Smart budget tip</h3><p>${spent>state.budget*.8 ? "Your budget is nearly reached. Prioritize essentials and compare alternatives." : "You are within a comfortable budget range."}</p><ul><li>Review unit prices, not package prices.</li><li>Remove duplicates before checkout.</li><li>Keep a 10% buffer for in-store changes.</li></ul></div>
    </div>`;
}

function reminderStatus(r) {
  if (r.done) return "Done";
  const target = new Date(r.date).setSeconds(0,0), today = new Date().setHours(0,0,0,0), targetDay = new Date(r.date).setHours(0,0,0,0);
  if (targetDay < today) return "Overdue";
  if (targetDay === today) return "Due today";
  return "Upcoming";
}
function formatReminderDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short"}).format(new Date(value));
}
function renderReminders() {
  $("#view-root").innerHTML = `${pageHeading("Product reminders","Track restocks and expiry or warranty dates.","<button class=\"primary-button\" id=\"open-reminder\">+ Create reminder</button>")}
    <div class="reminder-grid">${["Upcoming","Due today","Overdue"].map(section => {
      const list=state.reminders.filter(r=>!r.done ? reminderStatus(r)===section : false);
      return `<div class="card reminder-column"><div class="card-header"><h2>${section}</h2><span class="history-badge">${list.length}</span></div><div class="reminder-list">${list.length?list.map(reminderCard).join(""):emptyState(`No ${section.toLowerCase()} reminders`,"")}</div></div>`;
    }).join("")}
    <div class="card" style="grid-column:1/-1"><div class="card-header"><h2>Completed reminders</h2><span class="history-badge">${state.reminders.filter(r=>r.done).length}</span></div><div class="reminder-list">${state.reminders.filter(r=>r.done).length?state.reminders.filter(r=>r.done).map(reminderCard).join(""):emptyState("No completed reminders","")}</div></div></div>`;
  $("#open-reminder").addEventListener("click",()=>openReminderModal());
  bindReminderActions();
}
function reminderCard(r) {
  return `<div class="reminder-item ${r.done?"done":""}"><h3>${escapeHtml(r.name)}</h3><p>${escapeHtml(r.type)} · ${formatReminderDate(r.date)}</p>${r.notes?`<p>${escapeHtml(r.notes)}</p>`:""}<div class="reminder-meta"><span class="history-badge">${reminderStatus(r)}</span><div class="reminder-actions">${r.done?"":`<button title="Mark done" data-done-reminder="${r.id}">✓</button>`}<button title="Edit" data-edit-reminder="${r.id}">✎</button><button title="Delete" data-delete-reminder="${r.id}">⌫</button></div></div></div>`;
}
function bindReminderActions() {
  $$("[data-done-reminder]").forEach(b=>b.addEventListener("click",()=>{const r=state.reminders.find(r=>r.id===b.dataset.doneReminder);r.done=true;save();renderReminders();toast("Reminder marked complete","success");}));
  $$("[data-edit-reminder]").forEach(b=>b.addEventListener("click",()=>openReminderModal(state.reminders.find(r=>r.id===b.dataset.editReminder))));
  $$("[data-delete-reminder]").forEach(b=>b.addEventListener("click",()=>{if(confirm("Delete this reminder?")){state.reminders=state.reminders.filter(r=>r.id!==b.dataset.deleteReminder);save();renderReminders();}}));
}
function openReminderModal(reminder=null) {
  editingReminderId=reminder?.id||null;
  const modal=document.createElement("div"); modal.className="modal-backdrop";
  modal.innerHTML=`<div class="card modal"><div class="card-header"><h2>${reminder?"Edit reminder":"Create reminder"}</h2><button class="text-button" id="close-reminder-modal">Close</button></div>
    <form id="reminder-form" class="form-grid"><div class="field"><label>Product name</label><input name="name" required maxlength="80" value="${escapeHtml(reminder?.name||"")}"></div><div class="field"><label>Reminder type</label><select name="type">${["Restock","Expiry","Warranty"].map(t=>`<option ${reminder?.type===t?"selected":""}>${t}</option>`).join("")}</select></div><div class="field" style="grid-column:span 2"><label>Target date and time</label><input name="date" type="datetime-local" required value="${reminder?.date?reminder.date.slice(0,16):""}"></div><div class="field" style="grid-column:span 2"><label>Notes (optional)</label><textarea name="notes" rows="3">${escapeHtml(reminder?.notes||"")}</textarea></div></form>
    <div class="modal-footer"><button class="icon-btn" id="cancel-reminder-modal">Cancel</button><button class="primary-button" id="save-reminder">Save reminder</button></div></div>`;
  document.body.appendChild(modal);
  const close=()=>modal.remove(); $("#close-reminder-modal",modal).addEventListener("click",close);$("#cancel-reminder-modal",modal).addEventListener("click",close);
  $("#save-reminder",modal).addEventListener("click",()=>{
    const form=$("#reminder-form",modal); if(!form.reportValidity())return;
    const data=Object.fromEntries(new FormData(form)); const date=new Date(data.date);
    if(isNaN(date.getTime())){toast("Enter a valid date","error");return;}
    const record={id:editingReminderId||uid(),name:data.name.trim(),type:data.type,date:date.toISOString(),notes:data.notes.trim(),done:false};
    if(editingReminderId)state.reminders[state.reminders.findIndex(r=>r.id===editingReminderId)]=record;else state.reminders.push(record);
    save();close();renderReminders();toast("Reminder saved","success");
  });
}

function renderHistory() {
  const total=state.history.reduce((s,h)=>s+h.total,0);
  $("#view-root").innerHTML=`${pageHeading("Shopping history","Checkout records saved on this device.","")}
    <div class="card"><div class="card-header"><h2>Past purchases</h2><strong class="history-total">${money(total)}</strong></div>
      <div class="table-wrap">${state.history.length?`<table class="data-table"><thead><tr><th>Checkout</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th></tr></thead><tbody>${state.history.map(h=>`<tr><td><strong>${escapeHtml(h.name)}</strong></td><td>${formatReminderDate(h.date)}</td><td>${h.items}</td><td><strong>${money(h.total)}</strong></td><td><span class="history-badge">Paid</span></td></tr>`).join("")}</tbody></table>`:emptyState("No shopping history yet","Complete Pay Now in the barcode scanner.")}</div>
    </div>`;
}

function renderSettings() {
  $("#view-root").innerHTML=`${pageHeading("Settings","Personalize SmartCart AI and Google sign-in.","")}
    <div class="settings-grid">
      <div class="card settings-section"><h2>Appearance</h2><div class="setting-row"><span>Dark mode</span><button class="switch ${document.documentElement.dataset.theme==="dark"?"on":""}" id="settings-theme" aria-label="Toggle dark mode"></button></div></div>
      <div class="card settings-section"><h2>Preferences</h2><div class="setting-row"><span>Smart tips</span><button class="switch ${state.settings?.smartTips?"on":""}" id="settings-tips" aria-label="Toggle smart tips"></button></div><div class="setting-row"><span>Browser reminders</span><button class="switch ${state.settings?.notifications?"on":""}" id="settings-notifications" aria-label="Toggle notifications"></button></div></div>
      <div class="card settings-section"><h2>Google account</h2><div class="setting-row"><span>${state.user?escapeHtml(state.user.email):getGoogleClientId()?"Google sign-in ready":"Google Client ID not configured"}</span>${state.user?`<button class="icon-btn" id="settings-auth">Sign out</button>`:`<div id="settings-google-login"></div>`}</div></div>
      <div class="card settings-section"><h2>Data</h2><div class="setting-row"><span>Stored for this Google account</span><button class="icon-btn" id="reset-data">Reset app data</button></div></div>
    </div>`;
  $("#settings-theme").addEventListener("click",()=>applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark"));
  $("#settings-tips").addEventListener("click",e=>{state.settings={...state.settings,smartTips:!state.settings?.smartTips};save();e.currentTarget.classList.toggle("on");});
  $("#settings-notifications").addEventListener("click",async e=>{if("Notification" in window){const permission=await Notification.requestPermission();state.settings={...state.settings,notifications:permission==="granted"};}else{state.settings={...state.settings,notifications:false};toast("Browser notifications are unavailable","error");}save();e.currentTarget.classList.toggle("on",state.settings.notifications);});
  $("#settings-auth")?.addEventListener("click",()=>{
    if (apiSession) fetch("/api/auth/logout",{method:"POST",headers:{Authorization:`Bearer ${apiSession}`}}).catch(()=>{});
    localStorage.removeItem("smartcart-session");
    apiSession="";
    state=structuredClone(defaults);
    renderUser();renderSettings();toast("Signed out");
  });
  if (!state.user && $("#settings-google-login")) initGoogleAuth("settings-google-login");
  $("#reset-data").addEventListener("click",()=>{
    if (!confirm("Reset SmartCart AI data?")) return;
    if (!apiSession) { state=structuredClone(defaults); renderCurrentPage(); toast("Data reset","success"); return; }
    fetch("/api/state",{method:"DELETE",headers:{Authorization:`Bearer ${apiSession}`}})
      .then(response=>response.ok?response.json():Promise.reject())
      .then(()=>{state=structuredClone(defaults);renderCurrentPage();toast("Data reset","success");})
      .catch(()=>toast("Could not reset server data","error"));
  });
}

const pageNames={dashboard:"Dashboard","shopping-list":"My Shopping List",scanner:"Barcode Scanner & Pay",budget:"Budget & Predictor",suggestions:"AI Suggestions",reminders:"Product Reminders",history:"Shopping History",settings:"Settings"};
function navigate(page) {
  if (!pageNames[page]) page="dashboard";
  location.hash=page;
  $$(".nav-link").forEach(a=>a.classList.toggle("active",a.dataset.page===page));
  $("#page-breadcrumb").textContent=pageNames[page];
  $("#sidebar").classList.remove("open"); $("#mobile-scrim").classList.remove("show"); $("#menu-toggle").setAttribute("aria-expanded","false");
  renderCurrentPage();
  $("#view-root").focus({preventScroll:true});
}
function renderCurrentPage() {
  const page=location.hash.replace("#","")||"dashboard";
  ({dashboard:renderDashboard,"shopping-list":renderShoppingList,scanner:renderScanner,budget:renderBudget,suggestions:renderSuggestions,reminders:renderReminders,history:renderHistory,settings:renderSettings}[page]||renderDashboard)();
}

function maybeNotifyReminders() {
  if (!state.settings?.notifications || !("Notification" in window) || Notification.permission!=="granted") return;
  state.reminders.filter(r=>!r.done&&reminderStatus(r)!=="Upcoming").forEach(r=>new Notification(`SmartCart: ${r.name}`,{body:r.notes||`${r.type} reminder`}));
}

function init() {
  applyTheme(localStorage.getItem("smartcart-theme")||"light");
  renderUser(); updateNavCounts(); renderCurrentPage();
  if (apiSession) {
    fetch("/api/auth/me",{headers:{Authorization:`Bearer ${apiSession}`}})
      .then(response => response.ok ? response.json() : Promise.reject())
      .then(user => { state.user = user; renderUser(); loadBackendState(); })
      .catch(() => { apiSession = ""; localStorage.removeItem("smartcart-session"); state.user = null; renderUser(); });
  }
  $("#theme-toggle").addEventListener("click",()=>applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark"));
  $("#menu-toggle").addEventListener("click",()=>{const open=$("#sidebar").classList.toggle("open");$("#mobile-scrim").classList.toggle("show",open);$("#menu-toggle").setAttribute("aria-expanded",String(open));});
  $("#mobile-scrim").addEventListener("click",()=>{$("#sidebar").classList.remove("open");$("#mobile-scrim").classList.remove("show");});
  $$(".nav-link[data-page], [data-navigate]").forEach(el=>el.addEventListener("click",e=>{e.preventDefault();navigate(el.dataset.page||el.dataset.navigate);}));
  window.addEventListener("hashchange",()=>{
    const page=location.hash.replace("#","")||"dashboard";
    $$(".nav-link").forEach(a=>a.classList.toggle("active",a.dataset.page===page));
    $("#page-breadcrumb").textContent=pageNames[page]||"Dashboard";
    renderCurrentPage();
  });
  setInterval(maybeNotifyReminders,60000);
}
document.addEventListener("DOMContentLoaded",init);