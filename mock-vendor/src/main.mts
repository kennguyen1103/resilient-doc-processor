/* Entry point of the mock vendor container: `node src/main.mts` (Node 24 type stripping). */
import {
  createMockVendorServer,
  MOCK_VENDOR_SCENARIOS,
  type MockVendorScenario,
} from './mock-vendor.ts';

const env = process.env;
const scenario = (env.MOCK_VENDOR_SCENARIO || 'ok') as MockVendorScenario;
if (!MOCK_VENDOR_SCENARIOS.includes(scenario)) {
  console.error(`MOCK_VENDOR_SCENARIO must be one of: ${MOCK_VENDOR_SCENARIOS.join(', ')}`);
  process.exit(1);
}

const vendor = createMockVendorServer(
  {
    scenario,
    failures: Number(env.MOCK_VENDOR_FAILURES || 3),
    retryAfterSeconds: Number(env.MOCK_VENDOR_RETRY_AFTER_S || 2),
  },
  (entry) => console.log(JSON.stringify(entry)),
);

const { port } = await vendor.listen(Number(env.MOCK_VENDOR_PORT || 4000), '0.0.0.0');
console.log(
  JSON.stringify({ msg: 'mock vendor listening', port, ...vendor.state(), records: undefined }),
);

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => void vendor.close().then(() => process.exit(0)));
}
