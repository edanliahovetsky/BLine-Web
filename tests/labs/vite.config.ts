import { defineConfig, mergeConfig } from "vite";
import baseConfig from "../../vite.config";
import { fakeFeature, labsFeaturesModule } from "./fakeFeature";

export default defineConfig((env) =>
  mergeConfig(baseConfig(env), {
    cacheDir: "node_modules/.vite-labs",
    plugins: [
      {
        name: "bline-fake-labs-feature",
        apply: "serve",
        enforce: "pre",
        transform(_code: string, id: string) {
          if (id.endsWith("/src/labs/features.ts")) {
            return labsFeaturesModule([fakeFeature]);
          }
        },
      },
    ],
  }),
);
