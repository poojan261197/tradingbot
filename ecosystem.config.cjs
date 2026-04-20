module.exports = {
  apps: [{
    name: 'tradebot-india',
    script: './node_modules/tsx/dist/cli.cjs',
    args: './server/index.ts',
    interpreter: 'node',
    env: {
      NODE_ENV: 'development'
    },
    // Auto-restart on crash
    autorestart: true,
    // Restart policy
    max_restarts: 10,
    min_uptime: '30s',
    restart_delay: 5000,
    exp_backoff_restart_delay: 100,
    // Logging
    log_file: './logs/pm2.log',
    out_file: './logs/pm2-out.log',
    error_file: './logs/pm2-error.log',
    // Don't run if already running
    exec_mode: 'fork',
    instances: 1
  }]
};
