// This function never talks to the config store. It asks the extension on
// localhost:2773, which answers from memory while the cached value is fresh.
const get = async (name) => (await fetch(`http://localhost:2773/config/${name}`)).json();

exports.handler = async () => {
  const t0 = Date.now();
  const [flags, db] = await Promise.all([get('feature-flags'), get('db-url')]);
  return { tookMs: Date.now() - t0, featureFlags: flags, dbUrl: db };
};
