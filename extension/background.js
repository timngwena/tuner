import { openApp } from './lib/store.js';

// YouTube requires embedded players to identify the embedding app through the
// Referer header. Extension pages have no http(s) address, so the browser sends
// none and the player refuses to start. This rule supplies an identifier that is
// unique to this extension, only for players embedded in Tuner's own pages.
const REFERER_RULE_ID = 1;

async function installRefererRule() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [REFERER_RULE_ID],
    addRules: [
      {
        id: REFERER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            {
              header: 'referer',
              operation: 'set',
              value: `https://${chrome.runtime.id}.chromiumapp.org/`,
            },
          ],
        },
        condition: {
          urlFilter: '||www.youtube.com/embed/',
          resourceTypes: ['sub_frame'],
          initiatorDomains: [chrome.runtime.id],
        },
      },
    ],
  });
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await installRefererRule();
  if (details.reason === 'install') openApp();
});
chrome.runtime.onStartup.addListener(installRefererRule);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'open-app') openApp();
});
