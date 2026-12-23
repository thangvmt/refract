import fs from "node:fs";
import path from "node:path";
import { ApiPromise, WsProvider } from "@polkadot/api";
import { Keyring } from "@polkadot/keyring";
import { cryptoWaitReady, mnemonicGenerate } from "@polkadot/util-crypto";

const ENV_LOCAL_PATH = path.join(process.cwd(), ".env.local");
const DEFAULT_WS = "wss://test.finney.opentensor.ai:443";

function readExistingSeed() {
  if (!fs.existsSync(ENV_LOCAL_PATH)) return "";
  const content = fs.readFileSync(ENV_LOCAL_PATH, "utf8");
  const match = content.match(/^BITTENSOR_ATTESTOR_SEED=(.+)$/m);
  if (!match) return "";
  return match[1].trim().replace(/^["']|["']$/g, "");
}

function appendEnvSeed(mnemonic) {
  const existing = fs.existsSync(ENV_LOCAL_PATH)
    ? fs.readFileSync(ENV_LOCAL_PATH, "utf8")
    : "";
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  const line = `${prefix}# Isolated Bittensor Testnet-only attestor wallet (NO mainnet value)\nBITTENSOR_ATTESTOR_SEED="${mnemonic}"\nBITTENSOR_TESTNET_WS="${DEFAULT_WS}"\n`;
  fs.appendFileSync(ENV_LOCAL_PATH, line, "utf8");
}

async function main() {
  await cryptoWaitReady();
  let seed = readExistingSeed();
  let created = false;
  if (!seed) {
    seed = mnemonicGenerate(12);
    appendEnvSeed(seed);
    created = true;
  }

  const keyring = new Keyring({ type: "sr25519", ss58Format: 42 });
  const pair = keyring.addFromUri(seed);
  const address = pair.address;

  let freeTao = null;
  let balanceError = null;
  const provider = new WsProvider(DEFAULT_WS, 0);
  let api;
  try {
    api = await Promise.race([
      ApiPromise.create({ provider, noInitWarn: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("WS connect timeout")), 15_000)),
    ]);
    await api.isReady;
    const acc = await api.query.system.account(address);
    freeTao = Number(BigInt(acc.data.free.toString())) / 1e9;
  } catch (err) {
    balanceError = err instanceof Error ? err.message : String(err);
  } finally {
    try {
      if (api) await api.disconnect();
    } catch {}
  }

  // Output ONLY the public SS58 address and balance. NEVER log the mnemonic.
  console.log(
    JSON.stringify(
      {
        network: "finney-testnet",
        wsUrl: DEFAULT_WS,
        createdInEnvLocal: created,
        publicAddressSs58: address,
        freeTao,
        balanceError,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
