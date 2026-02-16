#!/usr/bin/env node
/**
 * Integration Tests
 *
 * Usage:
 *   node test.js
 *
 * Requires: geckodriver, selenium-webdriver, selenium-webext-bridge
 */

const path = require('path');
const {
  launchBrowser, cleanupBrowser, createTestServer,
  sleep, waitForCondition, TestResults
} = require('selenium-webext-bridge');

const EXT_DIR = path.join(__dirname);
const EXT_ID = 'firefox-merge-windows@apotenza92.com';

async function main() {
  console.log('Integration Tests');

  const results = new TestResults();
  const server = await createTestServer({ port: 8080 });
  let browser;
  let extBaseUrl;

  try {
    console.log('Setting up Firefox');
    browser = await launchBrowser({
      extensions: [EXT_DIR],
      firefoxArgs: ['-remote-allow-system-access']
    });
    const { driver, testBridge: bridge } = browser;

    try {
      extBaseUrl = await bridge.getExtensionUrl(EXT_ID);

      if (extBaseUrl) {
        results.pass('Get extension URL');
      } else {
        results.fail('Get extension URL',
          'Could not find extension');
      }
    } catch (e) {
      results.error('Get extension URL', e);
    }

    if (!extBaseUrl) {
      throw new Error('Extension URL not found');
    }

    const optionsUrl = `${extBaseUrl}/options.html`;

    console.log('----- Options Page -----');

    await driver.get(optionsUrl);
    await sleep(1500);

    // Options page contains expected elements.
    try {
      const structure = await driver.executeScript(() => {
        return {
          hasPreserve: document.getElementById('preserve-option') !== null,
          hasUnpin: document.getElementById('unpin-option') !== null,
          hasIgnore: document.getElementById('ignore-option') !== null,
          hasTitle: document.querySelector('.section-title') !== null
        };
      });

      if (structure.hasPreserve && structure.hasUnpin && structure.hasIgnore && structure.hasTitle) {
        results.pass('Options page contains expected elements');
      } else {
        results.fail('Options page contains expected elements', JSON.stringify(structure));
      }
    } catch (e) {
      results.error('Options page contains expected elements', e);
    }

    console.log('----- Settings Persistence -----');

    // Change to "unpin" and verify storage is set.
    try {
      await driver.executeScript(() => {
        const radio = document.getElementById('unpin-option');
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
      });
      await sleep(500);

      const stored = await driver.executeScript(async () => {
        const data = await browser.storage.local.get('pinnedTabBehavior');
        return data.pinnedTabBehavior;
      });

      if (stored === 'unpin') {
        results.pass('Setting "unpin" persists to storage');
      } else {
        results.fail('Setting "unpin" persists to storage', `got: "${stored}"`);
      }
    } catch (e) {
      results.error('Setting "unpin" persists to storage', e);
    }

    // Change to "ignore" and verify storage is set.
    try {
      await driver.executeScript(() => {
        const radio = document.getElementById('ignore-option');
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
      });
      await sleep(500);

      const stored = await driver.executeScript(async () => {
        const data = await browser.storage.local.get('pinnedTabBehavior');
        return data.pinnedTabBehavior;
      });

      if (stored === 'ignore') {
        results.pass('Setting "ignore" persists to storage');
      } else {
        results.fail('Setting "ignore" persists to storage', `got: "${stored}"`);
      }
    } catch (e) {
      results.error('Setting "ignore" persists to storage', e);
    }

    // Setting persists when page reloaded.
    try {
      await driver.get(optionsUrl);
      await sleep(1000);

      const checked = await driver.executeScript(() => {
        const selected = document.querySelector('input[name="pinnedBehavior"]:checked');
        return selected ? selected.value : null;
      });

      if (checked === 'ignore') {
        results.pass('Setting persists when page reloaded');
      } else {
        results.fail('Setting persists when page reloaded', `got: "${checked}"`);
      }
    } catch (e) {
      results.error('Setting persists when page reloaded', e);
    }

    // Reset to default.
    await driver.executeScript(async () => {
      await browser.storage.local.set({ pinnedTabBehavior: 'preserve' });
    });

    console.log('----- Merge Windows -----');

    await bridge.reset();

    // Create a second window with tabs.
    try {
      const windowsBefore = await bridge.getWindows();
      await bridge.createWindow('http://127.0.0.1:8080/window2-tab1');
      await sleep(1000);
      const windowsAfter = await bridge.getWindows();

      if (windowsAfter.length === windowsBefore.length + 1) {
        results.pass('Second window created');
      } else {
        results.fail('Second window created',
          `before: ${windowsBefore.length}, after: ${windowsAfter.length}`);
      }
    } catch (e) {
      results.error('Second window created', e);
    }

    // Count total tabs prior to merge.
    let totalTabsBefore;
    try {
      const tabs = await bridge.getTabs();
      totalTabsBefore = tabs.length;
      results.pass(`Total tabs before merge: ${totalTabsBefore}`);
    } catch (e) {
      results.error('Count tabs before merge', e);
    }

    // Trigger merge.
    try {
      const handles = await driver.getAllWindowHandles();
      await driver.switchTo().window(handles[0]);
      await sleep(500);

      await bridge.clickBrowserAction(EXT_ID);
      await sleep(2000);

      // Verify all windows were merged.
      const windowsAfter = await bridge.getWindows();

      if (windowsAfter.length === 1) {
        results.pass('All windows merged');
      } else {
        results.fail('All windows merged',
          `${windowsAfter.length} windows remain`);
      }
    } catch (e) {
      results.error('All windows merged', e);
    }

    // All tabs preserved after merge.
    try {
      await bridge.reset();
      const tabs = await bridge.getTabs();
      if (tabs.length === totalTabsBefore) {
        results.pass(`All ${tabs.length} tabs preserved after merge`);
      } else {
        results.fail('All tabs preserved after merge',
          `before: ${totalTabsBefore}, after: ${tabs.length}`);
      }
    } catch (e) {
      results.error('All tabs preserved after merge', e);
    }

    console.log('----- Merge: Preserve Pinned -----');

    // Set to preserve pinned tabs.
    await driver.get(optionsUrl);
    await sleep(500);
    await driver.executeScript(async () => {
      await browser.storage.local.set({ pinnedTabBehavior: 'preserve' });
    });

    await bridge.reset();

    try {
      // Create a second window.
      const window2 = await bridge.createWindow('http://127.0.0.1:8080/pinned-preserve-test');
      await sleep(1000);

      // Pin our new tab.
      const tabs = await bridge.getTabs();
      const window2Tab = tabs.find(t => t.windowId === window2.id);
      if (window2Tab) {
        await bridge.pinTab(window2Tab.id);
        await sleep(500);
      }

      // Switch back to the first window, trigger a merge.
      const handles = await driver.getAllWindowHandles();
      await driver.switchTo().window(handles[0]);
      await sleep(500);

      await bridge.clickBrowserAction(EXT_ID);
      await sleep(2000);

      // Our pinned tab should remain and still be pinned.
      const tabsAfter = await bridge.getTabs();
      const pinnedTabs = tabsAfter.filter(t => t.pinned);

      if (pinnedTabs.length >= 1) {
        results.pass('Pinned tab remains pinned');
      } else {
        results.fail('Pinned tab remains pinned',
          'no pinned tabs found');
      }
    } catch (e) {
      results.error('Pinned tab remains pinned', e);
    }

    // Clean up.
    try {
      const tabs = await bridge.getTabs();
      for (const tab of tabs.filter(t => t.pinned)) {
        await bridge.unpinTab(tab.id);
      }
    } catch (e) {
      console.log('Error cleaning up tabs');
    }

    console.log('----- Ignore Pinned Tabs on Merge -----');

    await driver.get(optionsUrl);
    await sleep(500);
    await driver.executeScript(async () => {
      await browser.storage.local.set({ pinnedTabBehavior: 'ignore' });
    });

    await bridge.reset();

    try {
      // Create a second window with one pinned tab and one regular tab.
      const window2 = await bridge.createWindow('http://127.0.0.1:8080/pinned-ignore-test');
      await sleep(1000);

      // Get tabs in window #2.
      let tabs = await bridge.getTabs();
      const window2Tab = tabs.find(t => t.windowId === window2.id);
      if (window2Tab) {
        await bridge.pinTab(window2Tab.id);
        await sleep(500);
      }
      const pinnedTabId = window2Tab ? window2Tab.id : null;

      // Add an unpinned tab to window #2
      const regularTab = await bridge.createTab('http://127.0.0.1:8080/regular-tab-ignore');
      await sleep(500);
      // Move the regular tab to window #2.
      await bridge.updateTab(regularTab.id, { windowId: window2.id });
      await sleep(500);

      const windowsBefore = await bridge.getWindows();

      // Switch to first window, merge.
      const handles = await driver.getAllWindowHandles();
      await driver.switchTo().window(handles[0]);
      await sleep(500);

      await bridge.clickBrowserAction(EXT_ID);
      await sleep(2000);

      // Second window should be closed after merge.
      const windowsAfter = await bridge.getWindows();

      if (windowsAfter.length === 1) {
        results.pass('Second window should be closed after merge');
      } else {
        results.fail('Second window should be closed after merge',
          `${windowsAfter.length} windows remain`);
      }
    } catch (e) {
      results.error('Second window should be closed after merge', e);
    }

    // Reset to default.
    try {
      await driver.get(optionsUrl);
      await sleep(500);
      await driver.executeScript(async () => {
        await browser.storage.local.set({ pinnedTabBehavior: 'preserve' });
      });
    } catch (e) {
      console.log('Error resetting');
    }
  } catch (e) {
    results.error('Test Suite', e);
  } finally {
    await cleanupBrowser(browser);
    server.close();
  }

  console.log('');
  const allPassed = results.summary();
  process.exit(results.exitCode());
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
