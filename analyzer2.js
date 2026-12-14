  // -------- GENERIC ANALYZER 2.0 --------
// Experimental semantic analyzer.
// Does NOT replace analyzer.js.

function analyzeOrderV2(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const result = {
    raw: text,
    lines,

    keywords: {
      po: [],
      shipTo: [],
      billTo: [],
      item: [],
      quantity: [],
      price: [],
      phone: [],
      email: [],
      country: []
    },

    sections: {
      shipTo: null,
      billTo: null,
      items: null
    },

    poCandidates: [],
    phoneCandidates: [],
    emailCandidates: [],
    addressCandidates: []
  };

  // --------------------------------
  // 1. Detect semantic labels
  // --------------------------------

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    for (const category of Object.keys(GENERIC_CONFIG_V2.labels)) {
      const labels = GENERIC_CONFIG_V2.labels[category];

      for (const label of labels) {
        const regex = new RegExp(
          `\\b${escapeRegexV2(label).replace(/\\ /g, "\\s+")}\\b`,
          "i"
        );

        if (regex.test(line)) {
          result.keywords[category].push({
            line: i,
            label,
            raw: line
          });

          break;
        }
      }
    }
  }

// --------------------------------
// 2. Detect PO candidates
// --------------------------------

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];

  // Ignore PO DATE and similar non-PO labels
  if (/^\s*PO\s+DATE\s*$/i.test(line)) {
    continue;
  }

  // PO number on the same line
  const inlineMatch = line.match(
    /\b(?:purchase\s+order|po)\b\s*(?:number|no\.?|#)?\s*:?\s*([A-Z0-9][A-Z0-9-]{3,})\b/i
  );

  if (inlineMatch) {
  const poValue = inlineMatch[1].toUpperCase();

  if (poValue !== "DATE") {
    result.poCandidates.push({
      value: poValue,
      line: i,
      raw: line,
      score: 1
    });

    continue;
  }
}

  // PO number on the following line
  if (
    /^\s*(?:purchase\s+order|po(?:\s*(?:number|no\.?|#))?)(?:\s+date)?\s*:?\s*$/i.test(line)
  ) {
    const nextLine = lines[i + 1] || "";

    const nextLineMatch = nextLine.match(
      /^\s*([A-Z0-9][A-Z0-9-]{3,})(?:\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4})?\s*$/i
    );

    if (nextLineMatch) {
      result.poCandidates.push({
        value: nextLineMatch[1].toUpperCase(),
        line: i + 1,
        raw: nextLine,
        score: 1
      });
    }
  }
}

  // --------------------------------
  // 3. Detect phone candidates
  // --------------------------------

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(
      /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/
    );

    if (match) {
      result.phoneCandidates.push({
        value: match[0].replace(/\D/g, ""),
        line: i,
        raw: lines[i],
        score: 1
      });
    }
  }

  // --------------------------------
  // 4. Detect email candidates
  // --------------------------------

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i
    );

    if (match) {
      result.emailCandidates.push({
        value: match[0],
        line: i,
        raw: lines[i],
        score: 1
      });
    }
  }

  // --------------------------------
  // 5. Detect Ship To section
  // --------------------------------

  result.sections.shipTo = detectSectionV2(
    lines,
    result.keywords.shipTo,
    GENERIC_CONFIG_V2.sectionEndLabels.shipTo
  );

  // --------------------------------
  // 6. Detect Bill To section
  // --------------------------------

  result.sections.billTo = detectSectionV2(
    lines,
    result.keywords.billTo,
    GENERIC_CONFIG_V2.sectionEndLabels.shipTo
  );

  // --------------------------------
  // 7. Detect item section
  // --------------------------------

  result.sections.items = detectItemSectionV2(
    lines,
    result.keywords.item
  );

  // --------------------------------
  // 8. Analyze possible address blocks
  // --------------------------------

  result.addressCandidates = detectAddressCandidatesV2(
    lines,
    result.sections.shipTo
  );

  result.address = buildStructuredAddressV2(result);

  debugLog("===== ANALYZER 2.0 =====");
  debugLog("V2 KEYWORDS:", result.keywords);
  debugLog("V2 SECTIONS:", result.sections);
  debugLog("V2 PO:", result.poCandidates);
  debugLog("V2 PHONE:", result.phoneCandidates);
  debugLog("V2 EMAIL:", result.emailCandidates);
  debugLog("V2 ADDRESS:", result.addressCandidates);
  debugLog("V2 STRUCTURED ADDRESS:", result.address);

  return result;
}


// --------------------------------
// Section detection
// --------------------------------

function detectSectionV2(lines, startKeywords, endLabels) {
  if (!startKeywords || !startKeywords.length) {
    return null;
  }

  const startLine = startKeywords[0].line;
  let endLine = lines.length;

  for (let i = startLine + 1; i < lines.length; i++) {
    const normalized = normalizeSemanticTextV2(lines[i]);

    if (
      endLabels.some(label =>
        normalized === normalizeSemanticTextV2(label)
      )
    ) {
      endLine = i;
      break;
    }
  }

    const firstLine = lines[startLine] || "";
    const startKeyword = startKeywords[0]?.label || "";

    const inlineContent = startKeyword
      ? firstLine
          .replace(
            new RegExp(
              `^\\s*${escapeRegexV2(startKeyword)}\\s*[:\\-]?\\s*`,
              "i"
            ),
            ""
          )
          .trim()
      : "";

    const sectionLines = [];

    // Keep the content that appears on the same line as the label.
    if (inlineContent) {
      sectionLines.push(inlineContent);
    }

    // Then keep the normal lines following the section header.
    sectionLines.push(...lines.slice(startLine + 1, endLine));

    return {
      startLine,
      endLine,
      lines: sectionLines
    };
  }


// --------------------------------
// Item section detection
// --------------------------------

function detectItemSectionV2(lines, itemKeywords) {
  if (!itemKeywords || !itemKeywords.length) {
    return null;
  }

  const startLine = Math.min(
    ...itemKeywords.map(item => item.line)
  );

  let endLine = lines.length;

  for (let i = startLine + 1; i < lines.length; i++) {
    const normalized = normalizeSemanticTextV2(lines[i]);

    if (
      GENERIC_CONFIG_V2.sectionEndLabels.items.some(label =>
        normalized === normalizeSemanticTextV2(label)
      )
    ) {
      endLine = i;
      break;
    }
  }

  return {
    startLine,
    endLine,
    lines: lines.slice(startLine, endLine)
  };
}


// --------------------------------
// Address candidate detection
// --------------------------------

function detectAddressCandidatesV2(lines, shipToSection) {
  const candidates = [];

  const searchLines =
    shipToSection && shipToSection.lines.length
      ? shipToSection.lines
      : lines;

  const usStates = {
  Alabama: "AL",
  Alaska: "AK",
  Arizona: "AZ",
  Arkansas: "AR",
  California: "CA",
  Colorado: "CO",
  Connecticut: "CT",
  Delaware: "DE",
  Florida: "FL",
  Georgia: "GA",
  Hawaii: "HI",
  Idaho: "ID",
  Illinois: "IL",
  Indiana: "IN",
  Iowa: "IA",
  Kansas: "KS",
  Kentucky: "KY",
  Louisiana: "LA",
  Maine: "ME",
  Maryland: "MD",
  Massachusetts: "MA",
  Michigan: "MI",
  Minnesota: "MN",
  Mississippi: "MS",
  Missouri: "MO",
  Montana: "MT",
  Nebraska: "NE",
  Nevada: "NV",
  "New Hampshire": "NH",
  "New Jersey": "NJ",
  "New Mexico": "NM",
  "New York": "NY",
  "North Carolina": "NC",
  "North Dakota": "ND",
  Ohio: "OH",
  Oklahoma: "OK",
  Oregon: "OR",
  Pennsylvania: "PA",
  "Rhode Island": "RI",
  "South Carolina": "SC",
  "South Dakota": "SD",
  Tennessee: "TN",
  Texas: "TX",
  Utah: "UT",
  Vermont: "VT",
  Virginia: "VA",
  Washington: "WA",
  "West Virginia": "WV",
  Wisconsin: "WI",
  Wyoming: "WY"
};

  const provinces = {
    "alberta": "AB",
    "british columbia": "BC",
    "manitoba": "MB",
    "new brunswick": "NB",
    "newfoundland and labrador": "NL",
    "newfoundland": "NL",
    "northwest territories": "NT",
    "nova scotia": "NS",
    "nunavut": "NU",
    "ontario": "ON",
    "prince edward island": "PE",
    "quebec": "QC",
    "saskatchewan": "SK",
    "yukon": "YT",
    "ab": "AB", "bc": "BC", "mb": "MB",
    "nb": "NB", "nl": "NL", "nt": "NT",
    "ns": "NS", "nu": "NU", "on": "ON",
    "pe": "PE", "qc": "QC", "sk": "SK",
    "yt": "YT"
  };

  // Remove phone numbers and normalize whitespace
  function cleanLineV2(value) {
    return String(value || "")
      .replace(/\+?1?[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g, "")
      .replace(/[\t\r\n]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  for (let i = 0; i < searchLines.length; i++) {
    const raw = searchLines[i];
    const line = cleanLineV2(raw);

    if (!line) continue;

    // Country
    const countryMatch = line.match(
      /(?:^|\s)(united states of america|united states|u\.s\.a\.|usa|canada)$/i
    );

    if (countryMatch) {
      const countryKey = normalizeSemanticTextV2(countryMatch[1]);

      candidates.push({
        type: "country",
        value: GENERIC_CONFIG_V2.countryMap[countryKey],
        raw: countryMatch[1],
        line: i,
        score: 1
      });
    }

    // Canadian postal code
    const postalMatch = line.match(
      /\b([A-Z]\d[A-Z])\s?(\d[A-Z]\d)\b/i
    );

    if (postalMatch) {
      const postalCode =
        `${postalMatch[1]} ${postalMatch[2]}`.toUpperCase();

      candidates.push({
        type: "postalCode",
        value: postalCode,
        line: i,
        score: 0.95
      });

      // Remove postal code and parse the remaining city/province
      const beforePostal = line
        .slice(0, postalMatch.index)
        .replace(/[, ]+$/, "")
        .trim();

      const parts = beforePostal
        .split(",")
        .map(part => part.trim())
        .filter(Boolean);

      if (parts.length >= 2) {
        const provinceKey =
          normalizeSemanticTextV2(parts[parts.length - 1]);

        const province = provinces[provinceKey];

        if (province) {
          const city = parts.slice(0, -1).join(", ");

          candidates.push({
            type: "city",
            value: city,
            line: i,
            score: 0.95
          });

          candidates.push({
            type: "province",
            value: province,
            raw: parts[parts.length - 1],
            line: i,
            score: 0.95
          });

          candidates.push({
            type: "cityProvincePostal",
            value: `${city}, ${province}, ${postalCode}`,
            city,
            province,
            postalCode,
            line: i,
            score: 1
          });
        }
      }
    }

    // Street address
    const streetMatch = line.match(
      /(?:^|\s)(\d{1,6}(?:-\d{1,6})?\s+.+)$/i
    );
    if (
      streetMatch &&
      !/^(?:apt(?:artment)?|unit|suite|ste\.?|building|bldg\.?|floor)\b/i.test(line.trim()) &&
      !/\b\d{5}(?:-\d{4})?(?=\s*(?:united states(?: of america)?|usa|u\.s\.a\.)?$)/i.test(line) &&
      GENERIC_CONFIG_V2.addressPatterns.street.some(pattern =>
        pattern.test(streetMatch[1])
      )
    ) {
      candidates.push({
        type: "street",
        value: streetMatch[1],
        line: i,
        score: 0.9
      });

    // Find the nearest meaningful recipient line before the street.
    let recipientIndex = -1;

    for (let j = i - 1; j >= 0; j--) {
      const possibleName = cleanLineV2(searchLines[j]);

      if (
        possibleName &&
        (
          /^[A-Z][a-z]+(?:[-'][A-Z][a-z]+)?(?:\s+[A-Z][a-z]+(?:[-'][A-Z][a-z]+)?){1,3}$/.test(possibleName) ||
          /^[A-Z][A-Z'-]+(?:\s+[A-Z][A-Z'-]+){1,3}$/.test(possibleName)
        ) &&
        !/\b(?:MOTORS?|AUTOMOTIVE|AUTO|LANDSCAPING|LANDSCAPE|LLC|INC|CORP|CORPORATION|COMPANY|CO\.|LTD)\b/i.test(possibleName) &&
        !/\d{5}/.test(possibleName) &&
        !/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/i.test(possibleName)
      ) { 
        recipientIndex = j;
        break;
      }
    }

    if (recipientIndex >= 0) {
      candidates.push({
        type: "recipient",
        value: cleanLineV2(searchLines[recipientIndex]),
        line: recipientIndex,
        score: 0.85
      });
    }
 }

    // Postal box / PO Box
    if (
      /^(?:(?:P\.?\s*O\.?\s*)?Box\s+\d+[A-Z0-9-]*|Post Office Box\s+\d+[A-Z0-9-]*)$/i.test(line)
    ) {
      candidates.push({
        type: "box",
        value: line,
        line: i,
        score: 0.95
      });
    }

    // Standalone apartment / unit identifier, e.g. G1, Apt 3B, Suite 205
    if (
      /^(?:apt\.?|unit|suite|ste\.?)\s*#?\s*[A-Z0-9-]+$/i.test(line) ||
      /^[A-Z]\d[A-Z0-9-]*$/i.test(line)
    ) {
      candidates.push({
        type: "unit",
        value: line,
        line: i,
        score: 0.8
      });
    }

    // US city/state/ZIP
    const zipMatch = line.match(
      /(\d{5}(?:-?\d{4})?)(?=\s*(?:united states(?: of america)?|usa|u\.s\.a\.)?$)/i
    );

    // Normalize compact ZIP+4, e.g. 451403687 → 45140-3687
    if (zipMatch) {
      zipMatch[1] = zipMatch[1].replace(
        /^(\d{5})-?(\d{4})$/,
        "$1-$2"
      );
    }

    if (zipMatch) {
      const beforeZip = line.slice(0, zipMatch.index).trim();

      const compactCityMatch = beforeZip.match(
        /(?:NW|NE|SW|SE|N|S|E|W)([A-Z][a-z]+(?:[ .'-]+[A-Z][a-z]+)*)\s+([A-Z]{2})$/
      );

      const normalCityMatch = beforeZip.match(
        /([A-Z][a-z]+(?:[ .'-]+[A-Z][a-z]+)*),?\s+([A-Z]{2})$/
      );

      const cityMatch = compactCityMatch || normalCityMatch;

      if (cityMatch) {
        const city = cityMatch[1];
        const state = cityMatch[2];

        candidates.push({
          type: "cityStateZip",
          value: `${city} ${state} ${zipMatch[1]}`,
          city,
          state,
          zip: zipMatch[1],
          line: i,
          score: 0.95
        });

        let streetAndName = beforeZip.slice(
          0,
          cityMatch.index
        );

        if (compactCityMatch) {
          const direction = beforeZip.match(
            /(NW|NE|SW|SE|N|S|E|W)(?=[A-Z][a-z])/
          );

          if (direction) {
            streetAndName += direction[1];
          }
        }

        const streetStart = streetAndName.search(
          /\d{1,6}\s+/
        );

        if (streetStart >= 0) {
          const recipient = streetAndName
            .slice(0, streetStart)
            .trim();

          const street = streetAndName
            .slice(streetStart)
            .trim();

          if (recipient) {
            candidates.push({
              type: "recipient",
              value: recipient,
              line: i,
              score: 0.8
            });
          }

          if (street) {
            candidates.push({
              type: "street",
              value: street,
              line: i,
              score: 0.9
            });
          }
        }
      }

      // US city/full state name/ZIP
const commaFullStateMatch = beforeZip.match(
  new RegExp(
    `^(.+?),\\s*(${Object.keys(usStates)
      .sort((a, b) => b.length - a.length)
      .join("|")})$`,
    "i"
  )
);

const noCommaFullStateMatch = beforeZip.match(
  new RegExp(
    `^(.+?)\\s+(${Object.keys(usStates)
      .sort((a, b) => b.length - a.length)
      .join("|")})$`,
    "i"
  )
);

const fullStateMatch =
  commaFullStateMatch || noCommaFullStateMatch;

if (fullStateMatch) {
  let city = fullStateMatch[1].trim();
  const stateName = fullStateMatch[2].trim();

  const state = usStates[
    Object.keys(usStates).find(
      key => key.toLowerCase() === stateName.toLowerCase()
    )
  ];

  if (commaFullStateMatch) {
  // Split recipient from the street first.
  const streetStart = beforeZip.search(/\d{1,6}\s+/);

  let parsedCity = city;
  let parsedStreet = "";
  let parsedRecipient = "";

  if (streetStart >= 0) {
    parsedRecipient = beforeZip
      .slice(0, streetStart)
      .trim();

    const streetAndCity = beforeZip
      .slice(streetStart)
      .trim();

    // Try to separate the street from a city that has been
    // placed on the same line after the street/unit.
    const inlineStreetCityMatch = streetAndCity.match(
      /^(.+?\b(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|way|parkway|pkwy|highway|hwy|circle|cir|place|pl|terrace|ter|trail|trl|loop)\b(?:\s+(?:apt|apr|apartment|unit|suite|ste|#)\s*#?\s*[A-Z0-9-]+)?)\s+(.+)$/i
    );

    if (inlineStreetCityMatch) {
      parsedStreet = inlineStreetCityMatch[1].trim();
      parsedCity = inlineStreetCityMatch[2].trim();
    } else {
      // Preserve the existing behavior if we can't identify
      // where the street ends.
      parsedStreet = streetAndCity;
    }
  }

  // Remove the full state name if it was included in the city.
  parsedCity = parsedCity
    .replace(new RegExp(`,?\\s*${escapeRegexV2(stateName)}$`, "i"), "")
    .trim();

  candidates.push({
    type: "cityStateZip",
    value: `${parsedCity} ${state} ${zipMatch[1]}`,
    city: parsedCity,
    state,
    zip: zipMatch[1],
    line: i,
    score: 0.95
  });

  if (parsedRecipient) {
    candidates.push({
      type: "recipient",
      value: parsedRecipient,
      line: i,
      score: 0.9
    });
  }

  if (parsedStreet) {
    candidates.push({
      type: "street",
      value: parsedStreet,
      line: i,
      score: 0.95
    });
  }
} else {
    const commaCityMatch = city.match(
      /^(.+)\s+([A-Z][a-z.'-]*)$/
    );

    if (commaCityMatch) {
      const beforeCity = commaCityMatch[1].trim();
      city = commaCityMatch[2].trim();

      candidates.push({
        type: "cityStateZip",
        value: `${city} ${state} ${zipMatch[1]}`,
        city,
        state,
        zip: zipMatch[1],
        line: i,
        score: 0.95
      });

      // Split recipient from street.
      const streetStart = beforeCity.search(/\d{1,6}\s+/);

      if (streetStart >= 0) {
        const recipient = beforeCity
          .slice(0, streetStart)
          .trim();

        const street = beforeCity
          .slice(streetStart)
          .trim();

        if (recipient) {
          candidates.push({
            type: "recipient",
            value: recipient,
            line: i,
            score: 0.9
          });
        }

        if (street) {
          candidates.push({
            type: "street",
            value: street,
            line: i,
            score: 0.95
          });
        }
      }
    } else {
      candidates.push({
        type: "cityStateZip",
        value: `${city} ${state} ${zipMatch[1]}`,
        city,
        state,
        zip: zipMatch[1],
        line: i,
        score: 0.95
            });
          }
        }
      }
    }
    
    // US city/state and ZIP on separate lines
    if (!zipMatch && i + 1 < searchLines.length) {
      const nextLine = cleanLineV2(searchLines[i + 1]);

      const separateLocalityMatch = line.match(
        /^(.+?),\s*([A-Z]{2})$/i
      );

      const separateZipMatch = nextLine.match(
        /^(\d{5}(?:-?\d{4})?)$/
      );

      if (separateZipMatch) {
        separateZipMatch[1] = separateZipMatch[1].replace(
          /^(\d{5})-?(\d{4})$/,
          "$1-$2"
        );
      }

      if (separateLocalityMatch && separateZipMatch) {
        const city = separateLocalityMatch[1].trim();
        const state = separateLocalityMatch[2].toUpperCase();
        const zip = separateZipMatch[1];

        candidates.push({
          type: "cityStateZip",
          value: `${city} ${state} ${zip}`,
          city,
          state,
          zip,
          line: i,
          score: 0.95
        });
      }
    }
  }

  return candidates;
}


function buildStructuredAddressV2(result) {
  const section = result.sections.shipTo;
  const lines = section?.lines || result.lines || [];
  const candidates = result.addressCandidates || [];

  function isNoise(line) {
    return (
      !line ||
      /^(customer information|ship to|shipping address|address|thanks[,!]?|best regards[,!]?)$/i.test(line) ||
      /^(?:po\s*(?:#|number|no\.?)?|purchase order)\s*[:#]/i.test(line) ||
      /^(?:t|tel|telephone|phone)\s*:/i.test(line) ||
      /@/.test(line) ||
      /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(line)
    );
  }

  const cleanLines = lines
    .map(line => String(line || "").trim())
    .filter(Boolean);

  const localityCandidates = candidates.filter(
  c =>
    c.type === "cityProvincePostal" ||
    c.type === "cityStateZip"
);

const locality = localityCandidates.length
  ? localityCandidates[localityCandidates.length - 1]
  : null;

const streetCandidates = candidates.filter(
  c => c.type === "street"
);

const street = locality
  ? streetCandidates
      .filter(c => c.line <= locality.line)
      .sort((a, b) => b.line - a.line)[0]
  : streetCandidates[0];

const country = candidates.find(c => c.type === "country");

  const address = {
    name: "",
    addr1: street?.value || "",
    addr2Lines: [],
    addr2: "",
    city: locality?.city || "",
    state: locality?.province || locality?.state || "",
    zip: locality?.postalCode || locality?.zip || "",
    country: country?.value || "",
    phone: ""
  };

    // --------------------------------
    // 1. Identify recipient
    // --------------------------------

  const recipientCandidate = street
  ? candidates
      .filter(
        c => c.type === "recipient" && c.line <= street.line
      )
      .sort((a, b) => b.line - a.line)[0]
  : candidates.find(c => c.type === "recipient");

  if (recipientCandidate) {
    address.name = recipientCandidate.value;

    // Lines between recipient and street are additional address info.
    if (street && street.line > recipientCandidate.line) {
      const beforeStreet = lines
        .slice(recipientCandidate.line + 1, street.line)
        .map(line => String(line || "").trim())
        .filter(line => !isNoise(line));

      address.addr2Lines.push(...beforeStreet);
    }
  }

  // --------------------------------
  // 2. Collect additional address lines
  // --------------------------------

  if (street && locality) {
    // Collect lines between street and city/postal information.
    if (locality.line > street.line) {
      const betweenLines = lines
        .slice(street.line + 1, locality.line)
        .map(line => String(line || "").trim())
        .filter(line => !isNoise(line));

      address.addr2Lines.push(...betweenLines);
    }
  }

  // --------------------------------
  // 3. Remove duplicates and format addr2
  // --------------------------------

  address.addr2Lines = [
    ...new Set(address.addr2Lines)
  ];

  address.addr2 = address.addr2Lines.join(", ");

  // --------------------------------
  // 4. Extract phone from Ship To section
  // --------------------------------

  for (const line of cleanLines) {
    const phoneMatch = line.match(
      /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/
    );

    if (phoneMatch) {
      address.phone = phoneMatch[0].replace(/\D/g, "");
      break;
    }
  }

  return address;
}


// --------------------------------
// Helpers
// --------------------------------

function normalizeSemanticTextV2(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\u00A0/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}


function escapeRegexV2(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
