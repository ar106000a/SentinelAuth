// A file of its own, because the API reference's code blocks can't take options
// with functions from astro.config.mjs.
import { defineEcConfig } from "@astrojs/starlight/expressive-code";

const background = ({ theme }) =>
  theme.type === "dark" ? "#14171b" : "#ffffff";

export default defineEcConfig({
  themes: ["dark-plus", "light-plus"],
  styleOverrides: {
    borderRadius: "10px",
    borderColor: "var(--sl-color-hairline)",
    codeBackground: background,
    frames: {
      shadowColor: "transparent",
      frameBoxShadowCssValue: "none",
      editorTabBarBackground: "var(--sl-color-gray-6)",
      editorActiveTabBackground: "transparent",
      editorActiveTabIndicatorTopColor: "transparent",
      terminalTitlebarBackground: "var(--sl-color-gray-6)",
      terminalBackground: background,
    },
    textMarkers: { markBackground: "#8b92a026", markBorderColor: "#8b92a0" },
  },
});
