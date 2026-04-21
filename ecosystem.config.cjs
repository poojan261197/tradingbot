module.exports = {
  apps: [
    {
      name: process.env.PM2_APP_NAME || "trading-bot",
      cwd: process.env.APP_DIR || __dirname,
      script: "./node_modules/tsx/dist/cli.cjs",
      args: "./server/index.ts",
      interpreter: "node",
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: "5000",
        SQLITE_PATH: "data/trading-agent.db",
      },
      env_development: {
        NODE_ENV: "development",
      },
      autorestart: true,
      watch: false,
      max_memory_restart: process.env.PM2_MAX_MEMORY || "1200M",
      max_restarts: 10,
      min_uptime: "30s",
      restart_delay: 5000,
      exp_backoff_restart_delay: 100,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      log_file: "./logs/pm2.log",
      out_file: "./logs/pm2-out.log",
      error_file: "./logs/pm2-error.log",
      merge_logs: true,
      exec_mode: "fork",
      instances: 1,
    },
  ],
};
