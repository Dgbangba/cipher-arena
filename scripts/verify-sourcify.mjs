// Keyless source verification on Sourcify (Etherscan needs an API key).
// Run after deploy:  node scripts/verify-sourcify.mjs
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHAIN_ID = "11155111";

async function main() {
  const deployment = JSON.parse(fs.readFileSync(path.join(root, "deployments", "sepolia.json"), "utf8"));
  const address = deployment.address;

  const check = await fetch(`https://sourcify.dev/server/check-by-addresses?addresses=${address}&chainIds=${CHAIN_ID}`);
  const checkJson = await check.json();
  console.log("Sourcify status before:", JSON.stringify(checkJson));

  // Collect sources + metadata from Hardhat build-info
  const buildInfoDir = path.join(root, "artifacts", "build-info");
  const files = fs.readdirSync(buildInfoDir).filter((f) => f.endsWith(".json"));
  let chosen = null;
  for (const f of files) {
    const bi = JSON.parse(fs.readFileSync(path.join(buildInfoDir, f), "utf8"));
    const contracts = bi.output?.contracts || {};
    for (const [src, cs] of Object.entries(contracts)) {
      if (cs.CipherArena) { chosen = { bi, src }; break; }
    }
    if (chosen) break;
  }
  if (!chosen) throw new Error("CipherArena not found in build-info; run npx hardhat compile first");

  const metadata = chosen.bi.output.contracts[chosen.src].CipherArena.metadata;
  const sources = {};
  for (const [name, s] of Object.entries(chosen.bi.input.sources)) sources[name] = s.content;
  sources["metadata.json"] = metadata;

  const form = new FormData();
  form.append("address", address);
  form.append("chain", CHAIN_ID);
  form.append("chosenContract", "1");
  for (const [name, content] of Object.entries(sources)) {
    form.append("files", new Blob([content], { type: "text/plain" }), name.split("/").pop());
  }
  const res = await fetch("https://sourcify.dev/server/verify", { method: "POST", body: form });
  const text = await res.text();
  console.log(`Sourcify verify HTTP ${res.status}:`, text.slice(0, 600));
  console.log(`Repo: https://repo.sourcify.dev/${CHAIN_ID}/${address}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
