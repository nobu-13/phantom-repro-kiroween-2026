// Sandboxed preload. Exposes exactly one frozen object, window.phantomStudio, whose functions each invoke one
// fixed channel. ipcRenderer itself, channel names chosen by the page, Node.js and Electron APIs are never exposed.
import { contextBridge, ipcRenderer } from 'electron';
import { buildStudioApi } from './api.ts';

contextBridge.exposeInMainWorld('phantomStudio', buildStudioApi((channel, ...args) => ipcRenderer.invoke(channel, ...args)));
