// PM2 ecosystem (spec §28.3). Start with: sudo -u esign pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'esign-api',
      script: 'src/api.js',
      cwd: '/srv/esign/app/backend',
      instances: 2,
      exec_mode: 'cluster',
      env: { NODE_ENV: 'production', PORT: 3060 }, // portal + API + /v verification page
      max_memory_restart: '700M',
      kill_timeout: 10000,
    },
    {
      name: 'esign-worker',
      script: 'src/worker.js',
      cwd: '/srv/esign/app/backend',
      instances: 1,
      exec_mode: 'fork',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '1500M',
      kill_timeout: 60000, // let running jobs finish
    },
  ],
};
