// Shared setup: a mock TMS on a free port, then the app configured to use it.
import { createMockTms } from '../scripts/mock-tms.js';

export async function setup(options) {
  const mock = createMockTms(options);
  await new Promise((r) => mock.server.listen(0, r));
  mock.server.unref();
  Object.assign(process.env, {
    TMS_BASE_URL: `http://127.0.0.1:${mock.server.address().port}`,
    TMS_RPM: '100000', DATA_FILE: '', QUIET: '1', FAKE_TODAY: '2026-12-25', // a Friday
    OPS_PASSWORD: 'secret', EVAL_HOOKS: '1', GEMINI_API_KEY: '',
  });
  return mock;
}
