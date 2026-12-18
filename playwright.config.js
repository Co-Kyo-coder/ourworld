import { chromium, defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath = process.env.CHROMIUM_PATH ||
  (process.platform === 'win32' && !existsSync(chromium.executablePath()) && existsSync(edge) ? edge : undefined);

export default defineConfig({
  testDir: './tests',
  testMatch: ['city.spec.js'],
  fullyParallel: false,
  workers: 1,
  timeout: process.env.OURWORLD_SOFTWARE_GL ? 120000 : 60000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    locale: 'zh-CN',
    baseURL: process.env.OURWORLD_TEST_URL || 'http://localhost:5173',
    viewport: { width: 1440, height: 1000 },
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath,
      args: process.env.OURWORLD_SOFTWARE_GL ? ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] : [],
    },
  },
});
