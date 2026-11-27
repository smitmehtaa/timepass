const SUPABASE_URL = "https://glfchipqawyzixhiehcr.supabase.co";
const SUPABASE_KEY = "sb_publishable_zpWa9oGqPavhNz6YXrIA6Q_gvm0RV_o";
const BUCKET_NAME = "product-images";

let sb = null;
let currentUser = null;
let currentRole = "staff";
let allItems = [];
let pendingCompressedPhoto = null;

// DOM Helpers
const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), duration);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatINR(num) {
  const n = Number(num) || 0;
  return "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function slugify(str) {
  return (
    String(str || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "general"
  );
}

function getPrivateData(item) {
  if (!item.inventory_private) return {};
  return Array.isArray(item.inventory_private)
    ? item.inventory_private[0] || {}
    : item.inventory_private;
}

function getImageUrl(imagePath) {
  if (!imagePath) return "";
  if (imagePath.startsWith("http")) return imagePath;
  const { data } = sb.storage.from(BUCKET_NAME).getPublicUrl(imagePath);
  return data?.publicUrl || "";
}

// =========================================================
// INITIALIZATION & AUTH
// =========================================================
function initSupabase() {
  if (typeof window.supabase === "undefined") {
    $("login-error").textContent =
      "Supabase library failed to load. Check internet connection and refresh.";
    $("login-error").classList.remove("hidden");
    $("login-btn").disabled = true;
    return false;
  }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  return true;
}

async function checkSession() {
  const { data } = await sb.auth.getSession();
  if (data.session?.user) {
    await enterApp(data.session.user);
  } else {
    showLogin();
  }
}

function showLogin() {
  $("app-view").classList.add("hidden");
  $("login-view").classList.remove("hidden");
  allItems = [];
}

async function enterApp(user) {
  currentUser = user;
  const { data: roleRow } = await sb
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();

  currentRole = roleRow?.role === "admin" ? "admin" : "staff";

  $("login-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");

  const badge = $("role-badge");
  badge.textContent = currentRole.toUpperCase();
  badge.classList.toggle("admin", currentRole === "admin");
  $("admin-bar").classList.toggle("hidden", currentRole !== "admin");

  await loadInventory();
}

// =========================================================
// LOAD & RENDER INVENTORY
// =========================================================
async function loadInventory() {
  $("inventory-grid").innerHTML = `<p class="empty-state">Loading stock...</p>`;

  const selectQuery =
    currentRole === "admin" ? "*, inventory_private(*)" : "*";

  const { data, error } = await sb
    .from("inventory_public")
    .select(selectQuery)
    .order("updated_at", { ascending: false });

  if (error) {
    $("inventory-grid").innerHTML = "";
    showToast("Load error: " + error.message, 4000);
    return;
  }

  allItems = data || [];
  populateCategoryFilter();
  renderInventory();
}

function populateCategoryFilter() {
  const select = $("category-filter");
  const prev = select.value;
  const cats = [
    ...new Set(allItems.map((i) => i.category).filter(Boolean)),
  ].sort();
  select.innerHTML =
    `<option value="ALL">All Categories</option>` +
    cats
      .map(
        (c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`
      )
      .join("");
  if (cats.includes(prev)) select.value = prev;
}

function renderInventory() {
  const q = $("search-input").value.trim().toLowerCase();
  const cat = $("category-filter").value;

  const filtered = allItems.filter((item) => {
    if (cat !== "ALL" && item.category !== cat) return false;
    if (!q) return true;
    const priv = currentRole === "admin" ? getPrivateData(item) : {};
    const haystack = [
      item.model_no,
      item.category,
      item.variant_note,
      priv.vendor_name,
      priv.private_notes,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });

  $("item-count").textContent = `${filtered.length} of ${allItems.length} items`;

  if (filtered.length === 0) {
    $("inventory-grid").innerHTML = "";
    $("empty-state").classList.remove("hidden");
    return;
  }
  $("empty-state").classList.add("hidden");

  $("inventory-grid").innerHTML = filtered
    .map((item) => {
      const imgUrl = getImageUrl(item.image_path);
      const stock = Number(item.live_stock) || 0;
      const stockClass =
        stock <= 0 ? "stock-out" : stock <= 3 ? "stock-low" : "stock-ok";
      const stockText = stock <= 0 ? "Out of Stock" : `In Stock: ${stock}`;

      let adminBlock = "";
      if (currentRole === "admin") {
        const p = getPrivateData(item);
        adminBlock = `
          <div class="private-box">
            <div class="private-title">Admin Only (Hidden from Staff)</div>
            <div class="private-row"><span>Quote Price:</span><strong>${formatINR(p.quote_price)}</strong></div>
            <div class="private-row"><span>Purchase / +18% GST:</span><strong>${formatINR(p.purchase_price)} / ${formatINR(p.purchase_price_gst)}</strong></div>
            <div class="private-row"><span>Vendor:</span><strong>${escapeHtml(p.vendor_name || "—")}</strong></div>
            <div class="private-row"><span>PO − Sales − Draft:</span><strong>${p.po_qty ?? 0} − ${p.sales_qty ?? 0} − ${p.draft_qty ?? 0}</strong></div>
            ${p.private_notes ? `<div class="private-row"><span>Notes:</span><span>${escapeHtml(p.private_notes)}</span></div>` : ""}
          </div>
          <div class="card-actions">
            <button class="btn outline small" data-action="sale" data-id="${item.id}">−1 Sale</button>
            <button class="btn outline small" data-action="po" data-id="${item.id}">+1 Stock</button>
            <button class="btn outline small" data-action="edit" data-id="${item.id}">Edit</button>
            <button class="btn danger small" data-action="delete" data-id="${item.id}">Del</button>
          </div>
        `;
      }

      return `
        <article class="card">
          <div class="card-img-wrap" data-zoom-url="${escapeHtml(imgUrl)}" data-zoom-title="${escapeHtml(item.model_no)} • ${escapeHtml(formatINR(item.final_price))}">
            ${
              imgUrl
                ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.model_no)}" loading="lazy" />`
                : `<span class="no-img">No Photo</span>`
            }
            <span class="stock-pill ${stockClass}">${stockText}</span>
          </div>
          <div class="card-body">
            <div class="card-head">
              <div class="model-title">${escapeHtml(item.model_no)}</div>
              <span class="cat-tag">${escapeHtml(item.category)}</span>
            </div>
            ${item.variant_note ? `<div class="variant-text">${escapeHtml(item.variant_note)}</div>` : ""}
            <div class="final-price">${formatINR(item.final_price)} <span>Final Price</span></div>
            ${adminBlock}
          </div>
        </article>
      `;
    })
    .join("");
}

// =========================================================
// IMAGE AUTO-COMPRESSION (Shrinks 1MB+ photo -> ~80-120KB WebP)
// =========================================================
function compressImage(file, maxSide = 1000, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("Compression failed"));
            resolve({
              blob,
              ext: blob.type === "image/webp" ? "webp" : "jpg",
              originalKB: Math.round(file.size / 1024),
              compressedKB: Math.round(blob.size / 1024),
            });
          },
          "image/webp",
          quality
        );
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// =========================================================
// ADD / EDIT / QUICK STOCK / DELETE (Admin)
// =========================================================
function openModal(item = null) {
  pendingCompressedPhoto = null;
  $("photo-input").value = "";
  $("compress-info").textContent = "";

  if (item) {
    const p = getPrivateData(item);
    $("modal-title").textContent = `Edit ${item.model_no}`;
    $("edit-id").value = item.id;
    $("edit-image-path").value = item.image_path || "";
    $("f-model").value = item.model_no || "";
    $("f-category").value = item.category || "";
    $("f-variant").value = item.variant_note || "";
    $("f-final-price").value = item.final_price ?? 0;
    $("f-quote-price").value = p.quote_price ?? 0;
    $("f-purchase-price").value = p.purchase_price ?? 0;
    $("f-purchase-gst").value = p.purchase_price_gst ?? 0;
    $("f-vendor").value = p.vendor_name || "";
    $("f-po").value = p.po_qty ?? 0;
    $("f-sales").value = p.sales_qty ?? 0;
    $("f-draft").value = p.draft_qty ?? 0;
    $("f-notes").value = p.private_notes || "";

    const url = getImageUrl(item.image_path);
    if (url) {
      $("photo-preview").src = url;
      $("photo-preview").classList.remove("hidden");
    } else {
      $("photo-preview").classList.add("hidden");
    }
  } else {
    $("modal-title").textContent = "Add New Item";
    $("item-form").reset();
    $("edit-id").value = "";
    $("edit-image-path").value = "";
    $("photo-preview").classList.add("hidden");
  }

  updateLiveStockCalc();
  $("item-modal").classList.remove("hidden");
}

function closeModal() {
  $("item-modal").classList.add("hidden");
}

function updateLiveStockCalc() {
  const po = parseInt($("f-po").value, 10) || 0;
  const sales = parseInt($("f-sales").value, 10) || 0;
  const draft = parseInt($("f-draft").value, 10) || 0;
  $("calc-live-stock").textContent = po - sales - draft;
}

async function saveItem(e) {
  e.preventDefault();
  const btn = $("save-item-btn");
  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
    const existingId = $("edit-id").value;
    const modelNo = $("f-model").value.trim();
    const category = $("f-category").value.trim();
    const variantNote = $("f-variant").value.trim();
    const finalPrice = parseFloat($("f-final-price").value) || 0;
    const quotePrice = parseFloat($("f-quote-price").value) || 0;
    const purchasePrice = parseFloat($("f-purchase-price").value) || 0;
    const purchaseGst =
      parseFloat($("f-purchase-gst").value) ||
      Number((purchasePrice * 1.18).toFixed(2));
    const vendorName = $("f-vendor").value.trim();
    const poQty = parseInt($("f-po").value, 10) || 0;
    const salesQty = parseInt($("f-sales").value, 10) || 0;
    const draftQty = parseInt($("f-draft").value, 10) || 0;
    const liveStock = poQty - salesQty - draftQty;
    const privateNotes = $("f-notes").value.trim();

    let imagePath = $("edit-image-path").value || "";

    if (pendingCompressedPhoto) {
      const filePath = `${slugify(category)}/${slugify(modelNo)}-${Date.now()}.${pendingCompressedPhoto.ext}`;
      const { error: upErr } = await sb.storage
        .from(BUCKET_NAME)
        .upload(filePath, pendingCompressedPhoto.blob, {
          contentType: pendingCompressedPhoto.blob.type,
          upsert: true,
        });
      if (upErr) throw upErr;
      imagePath = filePath;
    }

    let itemId = existingId;
    const publicPayload = {
      model_no: modelNo,
      category,
      variant_note: variantNote,
      live_stock: liveStock,
      final_price: finalPrice,
      image_path: imagePath,
      updated_at: new Date().toISOString(),
    };

    if (existingId) {
      const { error } = await sb
        .from("inventory_public")
        .update(publicPayload)
        .eq("id", existingId);
      if (error) throw error;
    } else {
      publicPayload.sync_key = `${slugify(category)}::${slugify(modelNo)}::${slugify(variantNote || Date.now().toString(36))}`;
      const { data, error } = await sb
        .from("inventory_public")
        .insert(publicPayload)
        .select("id")
        .single();
      if (error) throw error;
      itemId = data.id;
    }

    const { error: privErr } = await sb.from("inventory_private").upsert(
      {
        item_id: itemId,
        quote_price: quotePrice,
        purchase_price: purchasePrice,
        purchase_price_gst: purchaseGst,
        vendor_name: vendorName,
        po_qty: poQty,
        sales_qty: salesQty,
        draft_qty: draftQty,
        private_notes: privateNotes,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "item_id" }
    );
    if (privErr) throw privErr;

    closeModal();
    showToast("Item saved!");
    await loadInventory();
  } catch (err) {
    showToast("Error: " + err.message, 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = "Save Item";
  }
}

async function quickAdjustStock(itemId, action) {
  const item = allItems.find((i) => i.id === itemId);
  if (!item) return;
  const p = getPrivateData(item);

  let po = Number(p.po_qty) || 0;
  let sales = Number(p.sales_qty) || 0;
  const draft = Number(p.draft_qty) || 0;

  if (action === "sale") sales += 1;
  if (action === "po") po += 1;
  const newLive = po - sales - draft;

  const { error: e1 } = await sb
    .from("inventory_public")
    .update({ live_stock: newLive, updated_at: new Date().toISOString() })
    .eq("id", itemId);
  const { error: e2 } = await sb.from("inventory_private").upsert(
    {
      item_id: itemId,
      po_qty: po,
      sales_qty: sales,
      draft_qty: draft,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "item_id" }
  );

  if (e1 || e2) {
    showToast("Update failed: " + (e1?.message || e2?.message), 3500);
    return;
  }
  showToast(`${item.model_no} stock → ${newLive}`);
  await loadInventory();
}

async function deleteItem(itemId) {
  const item = allItems.find((i) => i.id === itemId);
  if (!item || !confirm(`Delete ${item.model_no} (${item.category})?`)) return;

  const { error } = await sb.from("inventory_public").delete().eq("id", itemId);
  if (error) {
    showToast("Delete error: " + error.message, 3500);
    return;
  }
  showToast("Item deleted");
  await loadInventory();
}

// =========================================================
// EXCEL SAMPLE, IMPORT & EXPORT (SheetJS)
// =========================================================
function downloadSampleExcel() {
  const sampleRows = [
    {
      "Model No": "CH-104",
      Category: "Chandeliers",
      Variant: "Gold 8-Arm (Vendor A)",
      "Final Price": 18500,
      "Quote Price": 22000,
      "Purchase Price": 11000,
      "Purchase + 18% GST": 12980,
      Vendor: "Royal Lights",
      PO: 10,
      Sales: 3,
      Draft: 1,
      Notes: "Crystal glass body",
    },
    {
      "Model No": "CH-104",
      Category: "Chandeliers",
      Variant: "Gold 8-Arm (Vendor B - Heavy)",
      "Final Price": 20500,
      "Quote Price": 24000,
      "Purchase Price": 12500,
      "Purchase + 18% GST": 14750,
      Vendor: "Shree Decor",
      PO: 6,
      Sales: 2,
      Draft: 0,
      Notes: "Same model no, heavier frame",
    },
    {
      "Model No": "HL-201",
      Category: "Hanging Lights",
      Variant: "Smoky Glass Single",
      "Final Price": 3200,
      "Quote Price": 3800,
      "Purchase Price": 1800,
      "Purchase + 18% GST": 2124,
      Vendor: "Royal Lights",
      PO: 15,
      Sales: 12,
      Draft: 1,
      Notes: "Fast moving",
    },
    {
      "Model No": "WL-305",
      Category: "Wall Lights",
      Variant: "Warm White Brass",
      "Final Price": 2400,
      "Quote Price": 2900,
      "Purchase Price": 1350,
      "Purchase + 18% GST": 1593,
      Vendor: "Metro Lamps",
      PO: 8,
      Sales: 8,
      Draft: 0,
      Notes: "Reorder soon",
    },
    {
      "Model No": "CL-409",
      Category: "Ceiling Lights",
      Variant: "3-Color LED Ring",
      "Final Price": 5500,
      "Quote Price": 6500,
      "Purchase Price": 3400,
      "Purchase + 18% GST": 4012,
      Vendor: "Shree Decor",
      PO: 12,
      Sales: 4,
      Draft: 0,
      Notes: "",
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Purchase Price");
  XLSX.writeFile(wb, "Shop-Sample-5-Items.xlsx");
  showToast("Sample 5-item Excel downloaded!");
}

async function importExcelFile(file) {
  showToast("Reading Excel file...");
  try {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: "array" });

    const sheetName =
      wb.SheetNames.find((n) => n.toLowerCase().includes("purchase")) ||
      wb.SheetNames[0];
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });

    if (!rows.length) {
      showToast("No rows found in sheet: " + sheetName, 3500);
      return;
    }

    const pick = (row, keys) => {
      for (const k of Object.keys(row)) {
        const clean = k.trim().toLowerCase();
        if (keys.includes(clean)) return row[k];
      }
      return "";
    };

    const usedKeys = new Set();
    const prepared = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const modelNo = String(
        pick(r, ["model no", "model", "model number", "code"])
      ).trim();
      if (!modelNo) continue;

      const category = String(
        pick(r, ["category", "type", "group"]) || "General"
      ).trim();
      const variant = String(
        pick(r, ["variant", "variant note", "description", "finish"])
      ).trim();
      const vendor = String(
        pick(r, ["vendor", "vendor name", "party", "party name"])
      ).trim();
      const finalPrice =
        parseFloat(pick(r, ["final price", "sale price", "price"])) || 0;
      const quotePrice =
        parseFloat(pick(r, ["quote price", "quote", "mrp"])) || 0;
      const purchasePrice =
        parseFloat(pick(r, ["purchase price", "cost", "purchase rate"])) || 0;
      const gstRaw = parseFloat(
        pick(r, [
          "purchase + 18% gst",
          "purchase price gst",
          "with gst",
          "gst price",
        ])
      );
      const purchaseGst = Number.isFinite(gstRaw)
        ? gstRaw
        : Number((purchasePrice * 1.18).toFixed(2));

      const po = parseInt(pick(r, ["po", "purchase order", "po qty"]), 10) || 0;
      const sales =
        parseInt(pick(r, ["sales", "sale", "sales qty"]), 10) || 0;
      const draft = parseInt(pick(r, ["draft", "draft qty"]), 10) || 0;
      const liveRaw = pick(r, ["live stock", "stock", "qty"]);
      const liveStock =
        liveRaw !== "" ? parseInt(liveRaw, 10) || 0 : po - sales - draft;
      const notes = String(
        pick(r, ["notes", "private notes", "remarks"])
      ).trim();

      let syncKey = `${slugify(category)}::${slugify(modelNo)}::${slugify(variant || vendor || "default")}`;
      if (usedKeys.has(syncKey)) syncKey += `-${idx}`;
      usedKeys.add(syncKey);

      prepared.push({
        pub: {
          sync_key: syncKey,
          model_no: modelNo,
          category,
          variant_note: variant,
          live_stock: liveStock,
          final_price: finalPrice,
          updated_at: new Date().toISOString(),
        },
        priv: {
          quote_price: quotePrice,
          purchase_price: purchasePrice,
          purchase_price_gst: purchaseGst,
          vendor_name: vendor,
          po_qty: po,
          sales_qty: sales,
          draft_qty: draft,
          private_notes: notes,
          updated_at: new Date().toISOString(),
        },
      });
    }

    if (!prepared.length) {
      showToast("No valid Model No column found.", 4000);
      return;
    }

    const { data: upsertedPub, error: pubErr } = await sb
      .from("inventory_public")
      .upsert(
        prepared.map((x) => x.pub),
        { onConflict: "sync_key" }
      )
      .select("id, sync_key");

    if (pubErr) throw pubErr;

    const idByKey = new Map(upsertedPub.map((row) => [row.sync_key, row.id]));
    const privRows = prepared
      .map((x) => ({ item_id: idByKey.get(x.pub.sync_key), ...x.priv }))
      .filter((x) => x.item_id);

    const { error: privErr } = await sb
      .from("inventory_private")
      .upsert(privRows, { onConflict: "item_id" });

    if (privErr) throw privErr;

    showToast(`Synced ${prepared.length} items from "${sheetName}"!`, 3500);
    await loadInventory();
  } catch (err) {
    showToast("Import error: " + err.message, 4500);
  }
}

function exportExcelBackup() {
  if (!allItems.length) {
    showToast("Nothing to export yet.");
    return;
  }
  const rows = allItems.map((i) => {
    const p = getPrivateData(i);
    return {
      "Model No": i.model_no,
      Category: i.category,
      Variant: i.variant_note,
      "Live Stock": i.live_stock,
      "Final Price": i.final_price,
      "Quote Price": p.quote_price ?? 0,
      "Purchase Price": p.purchase_price ?? 0,
      "Purchase + 18% GST": p.purchase_price_gst ?? 0,
      Vendor: p.vendor_name ?? "",
      PO: p.po_qty ?? 0,
      Sales: p.sales_qty ?? 0,
      Draft: p.draft_qty ?? 0,
      Notes: p.private_notes ?? "",
    };
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Purchase Price");
  XLSX.writeFile(
    wb,
    `Shop-Backup-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
  showToast("Excel backup downloaded!");
}

// =========================================================
// EVENT LISTENERS
// =========================================================
document.addEventListener("DOMContentLoaded", () => {
  if (!initSupabase()) return;
  checkSession();

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-error").textContent = "";
    $("login-error").classList.add("hidden");
    $("login-btn").disabled = true;
    $("login-btn").textContent = "Signing in...";

    const { data, error } = await sb.auth.signInWithPassword({
      email: $("login-email").value.trim(),
      password: $("login-password").value,
    });

    $("login-btn").disabled = false;
    $("login-btn").textContent = "Sign In";

    if (error) {
      $("login-error").textContent = error.message;
      $("login-error").classList.remove("hidden");
      return;
    }
    await enterApp(data.user);
  });

  $("logout-btn").addEventListener("click", async () => {
    await sb.auth.signOut();
    showLogin();
  });

  $("refresh-btn").addEventListener("click", loadInventory);
  $("search-input").addEventListener("input", renderInventory);
  $("category-filter").addEventListener("change", renderInventory);

  // Admin buttons
  $("add-item-btn").addEventListener("click", () => openModal(null));
  $("close-modal-btn").addEventListener("click", closeModal);
  $("cancel-modal-btn").addEventListener("click", closeModal);
  $("item-form").addEventListener("submit", saveItem);

  $("sample-excel-btn").addEventListener("click", downloadSampleExcel);
  $("export-excel-btn").addEventListener("click", exportExcelBackup);
  $("import-excel-btn").addEventListener("click", () => $("excel-input").click());
  $("excel-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) importExcelFile(file);
    e.target.value = "";
  });

  // Auto-calculate +18% GST and Live Stock inside form
  $("f-purchase-price").addEventListener("input", () => {
    const base = parseFloat($("f-purchase-price").value) || 0;
    $("f-purchase-gst").value = base ? (base * 1.18).toFixed(2) : "";
  });
  ["f-po", "f-sales", "f-draft"].forEach((id) =>
    $(id).addEventListener("input", updateLiveStockCalc)
  );

  // Photo picker with auto-compression
  $("photo-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $("compress-info").textContent = "Compressing photo...";
    try {
      const result = await compressImage(file);
      pendingCompressedPhoto = result;
      $("photo-preview").src = URL.createObjectURL(result.blob);
      $("photo-preview").classList.remove("hidden");
      $("compress-info").textContent = `Compressed: ${result.originalKB} KB → ${result.compressedKB} KB (.${result.ext})`;
    } catch (err) {
      $("compress-info").textContent = "Compression error: " + err.message;
    }
  });

  // Card clicks (Admin buttons + Zoom image)
  $("inventory-grid").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (btn) {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      if (action === "edit") {
        const item = allItems.find((i) => i.id === id);
        if (item) openModal(item);
      } else if (action === "delete") {
        deleteItem(id);
      } else if (action === "sale" || action === "po") {
        quickAdjustStock(id, action);
      }
      return;
    }

    const imgWrap = e.target.closest(".card-img-wrap");
    if (imgWrap && imgWrap.dataset.zoomUrl) {
      $("lightbox-img").src = imgWrap.dataset.zoomUrl;
      $("lightbox-caption").textContent = imgWrap.dataset.zoomTitle;
      $("lightbox").classList.remove("hidden");
    }
  });

  // Lightbox close
  $("close-lightbox").addEventListener("click", () =>
    $("lightbox").classList.add("hidden")
  );
  $("lightbox").addEventListener("click", (e) => {
    if (e.target === $("lightbox")) $("lightbox").classList.add("hidden");
  });
});
