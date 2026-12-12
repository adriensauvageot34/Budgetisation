// libvips is loaded by the native sharp binary, outside JavaScript import tracing.
const badgeNativeFiles = ["node_modules/@img/sharp-libvips-linux-x64/**/*"];

export default {
  serverExternalPackages: ["tesseract.js", "tesseract.js-core", "@tesseract.js-data/fra"],
  outputFileTracingIncludes: {
    "/api/composer/badge-library": badgeNativeFiles,
    "/api/composer/badge-library/image": badgeNativeFiles,
    "/api/mobile/budget/receipt": [...badgeNativeFiles, "node_modules/tesseract.js/src/worker-script/node/**/*",
      "node_modules/tesseract.js-core/**/*", "node_modules/@tesseract.js-data/fra/4.0.0/fra.traineddata.gz"],
  },
};
