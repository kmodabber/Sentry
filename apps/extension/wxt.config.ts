import { defineConfig } from "wxt";

// Permissions: keep to the minimum listed in doc 02. activeTab gives the URL of
// the tab only when the user clicks the Sentry icon. storage keeps the OpenPhish list on the
// device and alarms refreshes it every 12 hours (STY-64, STY-FR-11), both as doc 02 section 1
// lists them. No host permission: the Worker answers with CORS headers.
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "PhishClaw",
    description: "Tells you, in plain language, whether a page is likely phishing and why.",
    permissions: ["activeTab", "storage", "alarms"],
  },
});
