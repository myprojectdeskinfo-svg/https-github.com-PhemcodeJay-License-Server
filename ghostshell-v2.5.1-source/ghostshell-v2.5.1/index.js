'use strict';

/**
 * GhostShell - index.js
 * Root entry point. Bootstraps the manager and main modules,
 * wires cross-module callbacks, and owns the top-level app lifecycle.
 *
 * package.json "main" should point here instead of src/manager.js
 * so that initialisation order is explicit and controlled.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

// ── Module references (lazy-loaded after app is ready) ──────────────────────
let managerModule = null;
let mainModule    = null;

function requireModules() {
    if (!managerModule) managerModule = require('./src/manager.js');
    if (!mainModule)    mainModule    = require('./src/main.js');
}

// ── Prevent multiple instances of the app ───────────────────────────────────
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
    // Another instance is already running – focus it and exit this one
    app.quit();
} else {
    app.on('second-instance', () => {
        // Someone tried to run a second instance → focus the existing window
        requireModules();
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
            if (win.isMinimized()) win.restore();
            win.focus();
        }
    });
}

// ── App ready ────────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
    console.log('🚀 GhostShell starting up...');
    console.log('   app.isPackaged :', app.isPackaged);
    console.log('   userData path  :', app.getPath('userData'));
    console.log('   __dirname      :', __dirname);

    // Load modules now that Electron is initialised
    requireModules();

    // Wire the browser-close callback so manager.js knows when a Puppeteer
    // browser for a given instance has disconnected / been closed
    mainModule.setBrowserCloseCallback('*', (instanceId) => {
        if (managerModule && typeof managerModule.handleBrowserClose === 'function') {
            managerModule.handleBrowserClose(instanceId);
        }
    });

    // macOS only: install the privileged network-helper service if needed
    if (process.platform === 'darwin') {
        try {
            await mainModule.ensureNetworkServiceInstalled();
        } catch (err) {
            console.error('⚠️  Network service install failed (non-fatal):', err.message);
        }
    }

    // Delegate the rest of app startup (window creation, timers, IPC) to
    // manager.js – it owns the UI lifecycle
    if (typeof managerModule.startApp === 'function') {
        await managerModule.startApp();
    }

    // macOS: re-create the manager window when the dock icon is clicked and
    // there are no other open windows
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            if (typeof managerModule.createManagerWindow === 'function') {
                managerModule.createManagerWindow();
            }
        }
    });
});

// ── Window-all-closed ────────────────────────────────────────────────────────
app.on('window-all-closed', () => {
    // On macOS apps conventionally stay open until the user explicitly quits
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// ── Before-quit: gracefully stop all running Puppeteer instances ─────────────
app.on('before-quit', async (event) => {
    event.preventDefault(); // Hold quit until cleanup is done

    console.log('🛑 GhostShell shutting down – closing all browser instances...');

    try {
        requireModules();

        const { instanceStates } = require('./src/instanceStore');
        const instanceIds = Object.keys(instanceStates || {});

        for (const instanceId of instanceIds) {
            try {
                console.log(`🧹 Stopping instance ${instanceId}...`);
                await mainModule.stopScripts(instanceId);
            } catch (err) {
                console.error(`❌ Failed to stop instance ${instanceId}:`, err.message);
            }
        }

        console.log('✅ All instances stopped cleanly');
    } catch (err) {
        console.error('❌ Error during shutdown cleanup:', err.message);
    } finally {
        // Remove the listener to avoid infinite loop and actually quit
        app.removeAllListeners('before-quit');
        app.quit();
    }
});

// ── Unhandled rejection / exception safety net ───────────────────────────────
process.on('unhandledRejection', (reason) => {
    console.error('‼️  Unhandled Promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('‼️  Uncaught exception:', err.message);
    console.error(err.stack);
});
