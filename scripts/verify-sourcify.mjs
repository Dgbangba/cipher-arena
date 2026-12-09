import * as fs from "fs";

const ADDR = "0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b";
const CHAIN = 11155111;
const bi = JSON.parse(fs.readFileSync("artifacts/build-info/f51e34d249d16366b9b5bf6fba01fd78.json", "utf8"));

const body = {
  stdJsonInput: bi.input,
  compilerVersion: bi.solcLongVersion,
  contractIdentifier: "contracts/CipherArena.sol:CipherArena",
};

const res = await fetch(`https://sourcify.dev/server/v2/verify/${CHAIN}/${ADDR}`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "User-Agent": "cipher-arena-verify/1.0" },
  body: JSON.stringify(body),
});
const j = await res.json().catch(() => ({}));
console.log("POST status", res.status, JSON.stringify(j).slice(0, 600));
if (j.verificationId) {
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const s = await fetch(`https://sourcify.dev/server/v2/verify/${j.verificationId}`, { headers: { "User-Agent": "cipher-arena-verify/1.0" } });
    const sj = await s.json().catch(() => ({}));
    console.log("poll", i, JSON.stringify(sj).slice(0, 400));
    if (sj.isJobCompleted) { console.log("DONE", JSON.stringify(sj)); break; }
  }
}
