import { buildSnapshot, SNAPSHOT_PATH } from "../src/build-snapshot.mjs";

const started = Date.now();
try {
  const snapshot = await buildSnapshot({ persist: true });
  console.log(
    JSON.stringify(
      {
        ok: true,
        snapshot: SNAPSHOT_PATH,
        generatedAt: snapshot.meta.generatedAt,
        failures: snapshot.meta.failures,
        market: {
          ndx: snapshot.market.ndx?.latest,
          nqintel: snapshot.market.nqintel?.latest,
          asOf: snapshot.market.asOf,
        },
        companies: snapshot.companies.aggregate.count,
        relays: snapshot.relay.jvlang?.total ?? null,
        elapsedMs: Date.now() - started,
      },
      null,
      2,
    ),
  );
} catch (err) {
  console.error("REFRESH_FAILED", err);
  process.exitCode = 1;
}
