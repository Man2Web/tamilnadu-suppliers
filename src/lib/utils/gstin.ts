// ============================================================================
// GSTIN checks that work offline: format, check digit, state and PAN.
// (Live taxpayer details need the government GST portal, which requires a captcha.)
// ============================================================================

const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

const PAN_HOLDER_TYPES: Record<string, string> = {
  P: "Individual / Proprietor",
  C: "Company",
  H: "Hindu Undivided Family (HUF)",
  F: "Firm / LLP",
  A: "Association of Persons (AOP)",
  T: "Trust",
  B: "Body of Individuals (BOI)",
  L: "Local Authority",
  J: "Artificial Juridical Person",
  G: "Government",
};

export interface GstinCheck {
  gstin: string;
  isValidFormat: boolean;
  isChecksumValid: boolean;
  isValid: boolean;
  stateCode?: string;
  stateName?: string;
  pan?: string;
  holderType?: string;
  registrationNumber?: string; // 13th character: registration count under the same PAN
  problem?: string;
}

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(first14[i]);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

export function checkGstin(raw: string): GstinCheck {
  const gstin = String(raw || "").toUpperCase().replace(/\s+/g, "");
  if (gstin.length !== 15) {
    return { gstin, isValidFormat: false, isChecksumValid: false, isValid: false, problem: "A GSTIN has exactly 15 characters." };
  }
  if (!GSTIN_PATTERN.test(gstin)) {
    return {
      gstin,
      isValidFormat: false,
      isChecksumValid: false,
      isValid: false,
      problem: "This does not look like a GSTIN (2-digit state code, 10-character PAN, then 3 characters ending with Z and a check character).",
    };
  }
  const stateCode = gstin.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode];
  const pan = gstin.slice(2, 12);
  const isChecksumValid = gstinCheckDigit(gstin.slice(0, 14)) === gstin[14];
  const problem = !stateName
    ? `State code ${stateCode} does not exist.`
    : !isChecksumValid
    ? "The last character (check digit) is wrong. One of the characters was probably typed incorrectly."
    : undefined;
  return {
    gstin,
    isValidFormat: true,
    isChecksumValid,
    isValid: Boolean(stateName) && isChecksumValid,
    stateCode,
    stateName,
    pan,
    holderType: PAN_HOLDER_TYPES[pan[3]] || "Other",
    registrationNumber: gstin[12],
    problem,
  };
}

/** Official GST portal page where anyone can look up a taxpayer (requires solving a captcha). */
export const GST_PORTAL_SEARCH_URL = "https://services.gst.gov.in/services/searchtp";
