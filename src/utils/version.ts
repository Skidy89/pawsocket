import type { WAVersion } from "../config";

const SW_URL = "https://web.whatsapp.com/sw.js";

export const fetchLatestWaWebVersion = async (
  proxy?: string,
): Promise<WAVersion> => {
  const res = await fetch(SW_URL, {
    proxy,
    headers: {
      "Service-Worker": "script",
      "Sec-Fetch-Dest": "serviceworker",
      "Sec-Fetch-Site": "same-origin",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  });
  if (!res.ok) {
    throw new Error(`Fetching ${SW_URL} failed: HTTP ${res.status}`);
  }
  const match = (await res.text()).match(/\\?"client_revision\\?":\s*(\d+)/);
  if (!match?.[1]) {
    throw new Error("client_revision not found in sw.js");
  }
  return [2, 3000, Number(match[1])] as WAVersion;
};
