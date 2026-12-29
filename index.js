const config = require('./src/config');
const { createApp } = require('./src/app');
const { migrate } = require('./src/db/migrate');
const { seedDemo } = require('./src/db/seed');

async function start() {
  await migrate();
  if (config.demoMode) await seedDemo();
  createApp().listen(config.port, () => console.log(`EMS Suite API listening on port ${config.port}`));
}

start().catch((err) => {
  console.error('Could not start:', err);
  process.exit(1);
});
