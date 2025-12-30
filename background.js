// Side panel open behavior with safe fallbacks
chrome.runtime.onInstalled.addListener(async () => {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch (e) {
    console.warn('setPanelBehavior failed:', e);
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (chrome.sidePanel && chrome.sidePanel.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    } else {
      await chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
    }
  } catch (e) {
    console.error('Open panel failed:', e);
    await chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
  }
});
