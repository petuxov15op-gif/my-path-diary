import { defineConfig } from "vite"

const apiOrigin = "http://127.0.0.1:4179"

export default defineConfig({
  esbuild: { jsx: "automatic" },
  server: {
    proxy: {
      "/api": {
        target: apiOrigin,
        changeOrigin: true,
        configure(proxy) {
          proxy.on("proxyReq", (request, incoming) => {
            if (incoming.headers.origin === `http://${incoming.headers.host}`) request.setHeader("origin", apiOrigin)
          })
        },
      },
    },
  },
})
