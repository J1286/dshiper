// -------- MAIN PARSER --------

function parseOrder(order) {
  const detection = detectBestDealer(order);
  const dealer = detection.dealer;

  lastDetection = detection;

  const plugin = PARSER_PLUGINS[dealer] || PARSER_PLUGINS.generic;

  const result = plugin.parse(order);

  return result;
}

function getEffectiveDealerConfig(dealerName) {
  if (!dealerName) return null;

  const normalized = dealerName.trim().toLowerCase();

  // Temporary dealer takes priority
  if (window.temporaryDealerConfig?.[normalized]) {
    return window.temporaryDealerConfig[normalized];
  }

  // Permanent dealer
  if (DEALER_CONFIG?.[normalized]) {
    return DEALER_CONFIG[normalized];
  }

  return null;
}

function safeParseOrder(order) {
  const detection = detectBestDealer(order);
  const detectedDealer = detection?.dealer;

  lastDetection = detection;

  let result;
  console.log("PARSER ROUTE DEBUG:", {
  detectedDealer,
  hasPlugin: !!PARSER_PLUGINS[detectedDealer]
});

  if (PARSER_PLUGINS[detectedDealer]) {
    result = parseOrder(order);
  } else {
    result = parseGeneric(order);
  }

  const row = result[0] || {};

  // Compare V1 and V2 shipping addresses
  debugLog("V1 ADDRESS:", {
    name: row["Ship Name"],
    addr1: row["Ship Addr1"],
    addr2: row["Ship Addr2"],
    city: row["Ship City"],
    state: row["Ship State"],
    zip: row["Ship Zip"],
    country: row["Ship Country"],
    phone: row["Ship Phone"]
  });

  const comparisonV2 = analyzeOrderV2(order);
  window.lastV2Comparison = comparisonV2;
  debugLog("V2 ADDRESS:", comparisonV2.address);
  
  // Use Analyzer V2 for shipping address when enabled
  const useAnalyzerV2 =
  document.getElementById("analyzerV2Toggle")?.checked === true;

if (useAnalyzerV2) {
  let addr = comparisonV2.address;

  // Pelican POs ship directly to Pelican's warehouse.
  if (
    detectedDealer === "pelican" &&
    (!addr || !addr.addr1 || !addr.city)
  ) {
    const pelicanWarehouse = extractAddressPelicanWarehouse(order);

    if (
      pelicanWarehouse.addr1 &&
      pelicanWarehouse.city &&
      pelicanWarehouse.state &&
      pelicanWarehouse.zip
    ) {
      addr = pelicanWarehouse;

      debugLog(
        "ANALYZER V2 PELICAN WAREHOUSE FALLBACK:",
        addr
      );
    }
  }

    // V2 is primary. Use V1's recipient name only when both
    // analyzers agree on the shipping location.
if (addr && addr.addr1 && addr.city) {
  
  const v1RecipientName = row["Ship Name"];
  const v1Addr1 = row["Ship Addr1"];
  const v1Addr2 = row["Ship Addr2"];

  const normalizeLocation = value =>
    String(value || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");

  const v1HasLocation =
    row["Ship City"] &&
    row["Ship State"] &&
    row["Ship Zip"];

  const v1LocationMatchesV2 =
    v1HasLocation &&
    normalizeLocation(row["Ship City"]) === normalizeLocation(addr.city) &&
    normalizeLocation(row["Ship State"]) === normalizeLocation(addr.state) &&
    normalizeLocation(row["Ship Zip"]) === normalizeLocation(addr.zip);

  let businessName = "";

  if (v1LocationMatchesV2) {
    // V1 found a business name before the street address.
    // Preserve it when V1's second address line matches V2's street.
    if (
      v1Addr1 &&
      v1Addr2 &&
      normalizeLocation(v1Addr2).includes(
        normalizeLocation(addr.addr1)
      ) &&
      normalizeLocation(v1Addr1) !== normalizeLocation(addr.addr1)
    ) {
      businessName = v1Addr1;
    }

    const v1NameLooksLikeStreet =
      v1RecipientName &&
      /^(?:\d{1,6}\s+|P\.?O\.?\s+BOX\b)/i.test(v1RecipientName);

    row["Ship Name"] =
      !v1NameLooksLikeStreet && v1RecipientName
        ? v1RecipientName
        : addr.name || "";
  } else {
    // Different shipping locations: V2's recipient and address win.
    // Preserve an uppercase V1 business name as additional address info.
    const looksLikeBusinessName =
      v1RecipientName &&
      v1RecipientName === v1RecipientName.toUpperCase() &&
      /[A-Z]/.test(v1RecipientName) &&
      v1RecipientName.trim().split(/\s+/).length >= 2;

    if (looksLikeBusinessName) {
      businessName = v1RecipientName;
    }

    row["Ship Name"] = addr.name || "";
  }

    row["Ship Addr1"] = addr.addr1;
    row["Ship Addr2"] = [
      businessName,
      ...(addr.addr2 || "").split(",")
    ]
      .map(value => value.trim())
      .filter(Boolean)
      .filter((value, index, array) =>
        array.findIndex(
          item => normalizeLocation(item) === normalizeLocation(value)
        ) === index
      )
      .join(", ");

    row["Ship City"] = addr.city;
    row["Ship State"] = addr.state || "";
    row["Ship Zip"] = addr.zip || "";
    row["Ship Country"] = addr.country || row["Ship Country"] || "";
    row["Ship Phone"] = addr.phone || row["Ship Phone"] || "";

    debugLog("ANALYZER V2 ADDRESS OVERRIDE:", addr);
  } else {
    debugLog("ANALYZER V2 ADDRESS FAILED — USING V1:", addr);
  }

  // V2 PO detection is preferred when available
  const po = comparisonV2.poCandidates?.[0]?.value;

  if (po) {
    row["Cust. PO No."] = po;
    row["Tr.Orig.No."] = po;
  }

  debugLog("ANALYZER V2 PO OVERRIDE:", po);
}

  const itemCount = Object.keys(row).filter(
    (k) => k.includes("Item ID") && row[k]
  ).length;

  const hasItem = itemCount > 0;
  const hasGoodAddress = row["Ship Addr1"] && row["Ship City"];

  let qualityScore = 0;
  if (itemCount >= 1) qualityScore += 0.4;
  if (itemCount >= 2) qualityScore += 0.2;
  if (itemCount >= 3) qualityScore += 0.1;
  if (hasGoodAddress) qualityScore += 0.3;
  if (row["Tr.Orig.No."]) qualityScore += 0.1;

  if (!hasItem || !hasGoodAddress) {
    row["⚠️ Warning"] = "Missing Critical Data";
  } else if (qualityScore < 0.5) {
    row["⚠️ Warning"] = "Low Confidence Parse";
  }

  const fingerprint = order.replace(/\s+/g, " ").slice(0, 250);

  const confidence = detection?.confidence ?? 0;

  const shouldFlag =
    detectedDealer === "unknown" ||
    !hasItem ||
    !hasGoodAddress ||
    qualityScore < 0.5;

  if (shouldFlag) {
    const existing = unknownOrders.find((o) => o.fingerprint === fingerprint);

    if (existing) {
      existing.count = (existing.count || 1) + 1;
    } else {
      unknownOrders.push({
        fingerprint,
        raw: order,
        detectedDealer,
        confidence
      });
    }
  }

  updateUnknownTable();
  return result;
}

function buildRow(order, dealer, items, addr) {
  const config =
    getEffectiveDealerConfig(dealer) || DEALER_CONFIG["redline360"];

  const paymentSection = getSection(
    order,
    "Payment/Shipping",
    "Deliver To|Products|$"
  );
  
const portalPO =
  dealer === "omac" && /Pending Receipt/i.test(order)
    ? (order.match(/\bPO-[A-Za-z0-9-]+\b/i) || [])[0] || ""
    : "";

let po =
  portalPO ||
  matchFirst(paymentSection, GENERIC_RULES.po) ||
  matchFirst(order, GENERIC_RULES.po) ||
  "";

// Avoid treating PO DATE as a PO number
if (/^DATE$/i.test(po)) {
  po = "";
}

const row = {
  "DShipper ID": config.dshipper,
  "Tr.Orig.No.": po,
  "Cust. PO No.": po
};

  const MAX_ITEMS = 5;

  const priceSources = {};

  for (let i = 0; i < MAX_ITEMS; i++) {
    const item = items[i] || {};
    const sku = item.sku || "";

    // ALWAYS create all 5 item columns
    row[`Item ID ${i + 1}`] = sku;
    row[`Qty ${i + 1}`] = item.qty || "";

    if (item.price !== undefined && item.price !== "") {
      // Dealer explicitly supplied a price
      row[`Price ${i + 1}`] = Number(item.price);

      priceSources[i + 1] = "dealer";
    } else {
      // No dealer price → use Supabase price table
      row[`Price ${i + 1}`] = getPrice(dealer, sku);

      priceSources[i + 1] = "priceTable";
    }
  }

  // Save price sources AFTER all Item IDs exist
  for (let i = 1; i <= MAX_ITEMS; i++) {
    setPriceSource(row, i, priceSources[i] || "");
  }

  row["Ship Name"] = addr.name || "";
  row["Ship Addr1"] = addr.addr1 || "";
  row["Ship Addr2"] = addr.addr2 || "";
  row["Ship City"] = addr.city || "";
  row["Ship State"] = addr.state || "";
  row["Ship Zip"] = addr.zip || "";
  row["Ship Country"] = detectCountry(addr);
  row["Ship Phone"] = addr.phone || "";

  const isUS = /^(US|USA|United States)$/i.test(row["Ship Country"]);
  const emailConfig =
    dealer === "tdot" && isUS && config.us ? config.us : config;

  row["Ship Email"] = emailConfig.email;

  const country = (addr.country || "").toUpperCase();
  row["Ship Service"] = country === "CA" || country === "CANADA" ? "ST" : "GND";

  row["Ship Ins."] = "";
  row["Ship COD"] = "";

  row["Ship Confirm."] = "";

  // Z1 always uses third-party billing
  if (row["DShipper ID"] === "W7292") {
    row["Ship From"] = "Y";
    row["Ship Acct"] = "Y";
  }
  // TDOT only uses third-party billing for Canada
  else if (row["DShipper ID"] === "W7290" && row["Ship Country"] === "CA") {
    row["Ship From"] = "Y";
    row["Ship Acct"] = "Y";
  } else {
    row["Ship From"] = "";
    row["Ship Acct"] = "";
  }

  return [row];
}

function getOrderPriceKey(row, itemIndex) {
  return [
    row["DShipper ID"] || "",
    row["Tr.Orig.No."] || "",
    row[`Item ID ${itemIndex}`] || ""
  ]
    .join("|")
    .toLowerCase();
}

function setOrderPriceSource(row, itemIndex, source) {
  const sources = JSON.parse(localStorage.getItem("orderPriceSources") || "{}");

  const key = getOrderPriceKey(row, itemIndex);

  if (key) {
    sources[key] = source;
    localStorage.setItem("orderPriceSources", JSON.stringify(sources));
  }
}

function getOrderPriceSource(row, itemIndex) {
  const sources = JSON.parse(localStorage.getItem("orderPriceSources") || "{}");

  return sources[getOrderPriceKey(row, itemIndex)] || "";
}

function refreshOrderPrices(row) {
  const dealer = getDealerFromRow(row);

  let totalPrice = 0;

  for (let i = 1; i <= 5; i++) {
    const sku = (row[`Item ID ${i}`] || "").trim();
    const qty = Number(row[`Qty ${i}`]) || 0;

    if (!sku) {
      row[`Price ${i}`] = "";
      continue;
    }

    const source = getOrderPriceSource(row, i);

    // Dealer supplied price: NEVER overwrite it
    if (source === "dealer") {
      totalPrice += (Number(row[`Price ${i}`]) || 0) * qty;
      continue;
    }

    // Price-table price: refresh it
    const price = Number(getPrice(dealer, sku)) || 0;

    row[`Price ${i}`] = price;

    totalPrice += price * qty;
  }

  row["Ship Confirm."] = totalPrice > 500 ? "Y" : "";

  return row;
}

// -------- PRICE SOURCE MEMORY --------
// Keeps price-source information separate from the visible order row.
// This prevents _PriceSource columns from appearing in tables/exports.

function getOrderPriceMetaKey(row) {
  const parts = [
    row["DShipper ID"] || "",
    row["Tr.Orig.No."] || "",
    row["Cust. PO No."] || "",
    row["Ship Name"] || "",
    row["Ship Addr1"] || "",
    row["Ship City"] || "",
    row["Ship State"] || "",
    row["Ship Zip"] || "",
    row["Item ID 1"] || "",
    row["Item ID 2"] || "",
    row["Item ID 3"] || "",
    row["Item ID 4"] || "",
    row["Item ID 5"] || ""
  ];

  return parts.join("|").toLowerCase().replace(/\s+/g, " ").trim();
}

function loadPriceSourceMap() {
  try {
    return JSON.parse(localStorage.getItem("savedOrderPriceSources") || "{}");
  } catch (err) {
    console.warn("Could not load price source map:", err);
    return {};
  }
}

function savePriceSourceMap(map) {
  localStorage.setItem("savedOrderPriceSources", JSON.stringify(map));
}

function setPriceSource(row, itemIndex, source) {
  const map = loadPriceSourceMap();
  const key = getOrderPriceMetaKey(row);

  if (!map[key]) {
    map[key] = {};
  }

  map[key][itemIndex] = source;

  savePriceSourceMap(map);
}

function getPriceSource(row, itemIndex) {
  const map = loadPriceSourceMap();
  const key = getOrderPriceMetaKey(row);

  return map[key]?.[itemIndex] || "";
}


async function refreshAllPrices() {
  const button = document.getElementById("refreshSavedPricesButton");

  if (!Array.isArray(savedOrders) || !savedOrders.length) {
    if (button) {
      button.textContent = "⚠️ No Saved Orders";
      setTimeout(() => {
        button.textContent = "🔄 Refresh Prices";
      }, 2500);
    }
    return;
  }

  if (button?.disabled) return;

  if (button) {
    button.disabled = true;
    button.textContent = "⏳ Refreshing...";
  }

  try {
    // Collect current SKUs from all saved orders
    const skus = [
      ...new Set(
        savedOrders.flatMap((row) =>
          Array.from({ length: 5 }, (_, i) =>
            (row[`Item ID ${i + 1}`] || "").trim()
          )
        ).filter(Boolean)
      )
    ];

    // Force a fresh API lookup, bypassing the SKU cache
    const success = await loadPricesForSKUs(skus, true);

    if (!success) {
      throw new Error("Price API request failed");
    }

    // Recalculate after fresh prices have loaded
    savedOrders.forEach((row) => refreshOrderPrices(row));

    updateSavedTable();

    if (button) {
      button.textContent = "✅ Prices Updated";

      setTimeout(() => {
        button.textContent = "🔄 Refresh Prices";
      }, 2500);
    }
  } catch (error) {
    console.error("Saved order price refresh failed:", error);

    if (button) {
      button.textContent = "⚠️ Refresh Failed";

      setTimeout(() => {
        button.textContent = "🔄 Refresh Prices";
      }, 3000);
    }

    alert("Unable to refresh prices. Your saved orders have not been recalculated.");
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

function matchFirst(text, patterns) {
  for (let p of patterns) {
    const m = text.match(p);
    if (m) return (m[2] || m[1])?.trim();
  }
  return "";
}

function extractBlock(text, startPatterns, endPatterns) {
  let startIndex = -1;

  for (let p of startPatterns) {
    const m = text.search(p);
    if (m !== -1) {
      startIndex = m;
      break;
    }
  }

  if (startIndex === -1) return "";

  const afterStart = text.slice(startIndex);

  for (let p of endPatterns) {
    const m = afterStart.search(p);
    if (m !== -1) {
      return afterStart.slice(0, m);
    }
  }

  return afterStart;
}

function getSection(text, startLabel, endLabel) {
  const start = text.search(new RegExp(startLabel, "i"));
  if (start === -1) return "";

  const slice = text.slice(start);

  if (!endLabel) return slice;

  const end = slice.search(new RegExp(endLabel, "i"));
  return end === -1 ? slice : slice.slice(0, end);
}

// -------- DEALER DETECTION --------
function detectBestDealer(text) {
  const temporary = detectTemporaryDealer(text);

  if (temporary) {
    return {
      dealer: temporary.dealer,
      confidence: 1,
      temporary: true,
      config: temporary,
      ranked: []
    };
  }

  // existing permanent dealer detection below
  const ranked = scoreDealer(text);

  const best = ranked[0];

  if (!best || best.score < 0.45) {
    return {
      dealer: "unknown",
      confidence: best ? best.score : 0,
      ranked
    };
  }

  return {
    dealer: best.dealer,
    confidence: best.score,
    ranked
  };
}

function getDealerFromRow(row) {
  const dshipper = row["DShipper ID"];

  if (!dshipper) {
    return "redline360";
  }

  const permanentDealer = DSHIPPER_TO_DEALER[dshipper];

  if (permanentDealer) {
    return permanentDealer;
  }

  const temporaryDealers = window.temporaryDealerConfig || {};

  for (const [dealerName, config] of Object.entries(temporaryDealers)) {
    if (config?.dshipper === dshipper) {
      return dealerName;
    }
  }

  return "redline360";
}

function scoreDealer(text) {
  const t = text.toLowerCase();

  const scores = {
    aag: 0,
    redline360: 0,
    tdot: 0,
    z1: 0,
    ntxglow: 0,
    omac: 0,
    procivic: 0,
    ecs: 0,
    pelican: 0,
    obsession: 0
  };

  // -------- AAG --------
  if (t.includes("spec-d tuning items purchased")) scores.aag += 0.6;
  if (t.includes("bill to") && t.includes("ship to")) scores.aag += 0.2;
  if (t.includes("aag")) scores.aag += 0.2;

  // -------- REDLINE --------
  if (t.includes("redline360")) scores.redline360 += 0.8;
  if (t.includes("sku:")) scores.redline360 += 0.1;
  if (t.includes("quantity:")) scores.redline360 += 0.1;

  // -------- TDOT --------
  if (t.includes("tdot")) scores.tdot += 0.7;
  if (/tdot\s*performance/i.test(t)) scores.tdot += 0.3;

  // TDOT US format
  if (t.includes("new spec d tuning order po")) scores.tdot += 0.8;
  if (t.includes("specdtuning-")) scores.tdot += 0.2;

  // -------- Z1 --------
  if (t.includes("z1 motorsports")) scores.z1 += 0.8;
  if (t.includes("qty") && /[a-z0-9-]{6,}/i.test(t)) scores.z1 += 0.2;
  if (t.includes("purchase order") && t.includes("fedex")) scores.z1 += 0.2;
  if (t.includes("deliver to")) scores.z1 += 0.2;
  if (t.includes("purchase order number")) scores.z1 += 0.2;
  if (t.includes("products item number")) scores.z1 += 0.3;

  // -------- NTXGlow --------
  if (t.includes("ntxglow")) scores.ntxglow += 0.9;
  if (t.includes("sku / part #:")) scores.ntxglow += 0.3;
  if (t.includes("thank you, ntxglow")) scores.ntxglow += 0.5;

  // -------- OMAC --------
  if (t.includes("po-us")) scores.omac += 0.5;
  if (t.includes("pending receipt") && t.includes("unit price:")) {
  scores.omac += 0.5;
  }
  if (t.includes("vendor ship to total")) scores.omac += 0.3;
  if (t.includes("item vendor sku item description quantity upc-ean")) {
    scores.omac += 0.3;
  }

  // -------- PROCIVIC --------
  const signals = [
    t.includes("car type:"),
    t.includes("shipping method"),
    t.includes("ship to"),
    t.includes("purchase order"),
    t.includes("part number")
  ];

  if (signals.filter(Boolean).length >= 4) {
    scores.procivic += 0.9;
  }

  // -------- ECS --------
  if (t.includes("submission date")) scores.ecs += 0.3;
  if (t.includes("es#")) scores.ecs += 0.3;
  if (t.includes("mfg sku")) scores.ecs += 0.2;
  if (t.includes("qty req")) scores.ecs += 0.1;
  if (t.includes("unit price")) scores.ecs += 0.1;

  // -------- Pelican --------
  if (t.includes("pelican")) scores.pelican += 0.9;
  if (t.includes("drop-ship sub po")) scores.pelican += 0.3;
  if (t.includes("drop-ship these parts to the following address")) scores.pelican += 0.9;

  // -------- Obsession --------
  if (t.includes("auto obsession")) scores.obsession += 0.9;
  if (t.includes("spec-d part no")) scores.obsession += 0.3;

  return Object.entries(scores)
    .map(([dealer, score]) => ({ dealer, score }))
    .sort((a, b) => b.score - a.score);
}
