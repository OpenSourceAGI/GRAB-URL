import { defineConfig } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";

export default defineConfig({
  plugins: [
    dts({
      insertTypesEntry: true,
      include: [
        "src/svg/**/*.ts",
        "src/singlediv/**/*.ts",
        "src/thinking-orb/**/*.ts",
        "src/random/**/*.ts",
      ],
      outDir: "dist",
    }),
  ],
  build: {
    target: "es2022",
    lib: {
      entry: {
        "svg/index": resolve(__dirname, "src/svg/index.ts"),
        "singlediv/index": resolve(__dirname, "src/singlediv/index.ts"),
        "thinking-orb/index": resolve(__dirname, "src/thinking-orb/index.ts"),
        "random/index": resolve(__dirname, "src/random/index.ts"),
      },
      formats: ["es", "cjs"],
      fileName: (format, entryName) => `${entryName}.${format}.js`,
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: false,
      },
    },
    sourcemap: true,
    emptyOutDir: true,
  },
});
