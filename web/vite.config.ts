import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// 本地开发时把 API / 订阅请求代理到线上 Worker，避免跨域和反复部署
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    proxy: {
      "/api": { target: "https://sub.doulor.cn", changeOrigin: true, secure: true },
      "/sub": { target: "https://sub.doulor.cn", changeOrigin: true, secure: true },
    },
  },
});