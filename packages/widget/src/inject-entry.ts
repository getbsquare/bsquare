import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { createPageActions, type PageActionDeps, type PageActionsConfig } from './page/actions';
import { AgentCursor, type PointOptions } from './page/cursor';
import type { HostActionMeta } from './hooks/useAGUI';

export interface HostAction {
  name: string;
  description: string;
  parameters: {
    [key: string]: {
      type: string;
      description: string;
      required?: boolean;
    };
  };
  handler: (params: any) => Promise<any> | any;
  /** The page element this action works on, so the agent cursor can point at it:
   *  a selector, or a function of the action's arguments. */
  target?: string | ((params: any) => Element | string | null | undefined);
}

interface HostMessageHandler {
  type: string;
  description?: string;
  handler: (data: any) => void;
}

export interface BSquareAssistantConfig {
  apiUrl?: string;
  sessionId?: string;
  theme?: 'light' | 'dark';
  primaryColor?: string;
  apiToken?: string;
  tenantId?: string;
  containerId?: string;
  showNewConversationButton?: boolean;
  agentName?: string;
  welcomeMessage?: string;
  toolDisplay?: 'minimal' | 'detailed';
  toolLabel?: string | ((toolName: string) => string);
  suggestions?: string[];
  /** A2UI button clicks whose action name matches a host action: run it on the page
   *  right away ('direct', default) or ask the agent to do it ('agent'). */
  uiActions?: 'direct' | 'agent';
  onHostMessage?: (data: any) => void;
  hostActions?: HostAction[];
  /** Built-in page actions (read, highlight, scroll, fill, click). `true` enables the
   *  read-only ones; name `fill_field` / `click_element` to allow them. */
  pageActions?: PageActionsConfig;
  /** Show a labelled cursor that glides to the element a host action works on
   *  (actions with a `target`). Default true; false turns it off. */
  agentCursor?: boolean;
  hostMessageHandlers?: HostMessageHandler[];
}

interface HostMessage {
  type: string;
  data?: any;
  timestamp: number;
}

class BSquareAssistant {
  private config: BSquareAssistantConfig;
  private container: HTMLElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private root: any | null = null;
  private hostMessageHandlers: Map<string, (data: any) => void> = new Map();
  private hostActions: Map<string, HostAction> = new Map();
  private isDestroyed: boolean = false;
  /** Passed to the built-in page actions; the cursor fills `highlight` in later. */
  private pageActionDeps: PageActionDeps = {};
  /** The agent cursor overlay; created on first use. */
  private cursor: AgentCursor | null = null;

  constructor(config: BSquareAssistantConfig = {}) {
    this.config = {
      apiUrl: 'http://localhost:8001',
      theme: 'dark',
      containerId: 'bsquare-container',
      ...config
    };

    // highlight_element's ring is the action itself, so it pulses even with agentCursor: false.
    this.pageActionDeps.highlight = (el: Element) => this.getCursor()?.pulse(el, 2500);

    // Built-in page actions go first, so a user action with the same name replaces them.
    // They must be in the map before mount(), which hands the list to React once.
    if (this.config.pageActions) {
      createPageActions(this.config.pageActions, this.pageActionDeps).forEach(action => {
        this.hostActions.set(action.name, action);
      });
    }

    // Register host actions
    if (this.config.hostActions) {
      this.config.hostActions.forEach(action => {
        this.hostActions.set(action.name, action);
      });
    }

    // Register host message handlers
    if (this.config.hostMessageHandlers) {
      this.config.hostMessageHandlers.forEach(handler => {
        this.hostMessageHandlers.set(handler.type, handler.handler);
      });
    }
  }

  async mount(containerId?: string): Promise<void> {
    const targetId = containerId || this.config.containerId || 'bsquare-container';

    // Load the BSquare brand fonts into the host document (once)
    this.injectFontLink();

    // Find or create container
    this.container = document.getElementById(targetId);
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.id = targetId;
      this.container.className = 'bsquare-widget-container-root';
      document.body.appendChild(this.container);
    }
    // Also on a reused container, so the page outline never lists the widget's host or its fallback content.
    this.container.classList.add('bsquare-widget-container-root');

    // Create Shadow DOM for style isolation
    this.shadowRoot = this.container.attachShadow({ mode: 'open' });
    
    // Create a div inside shadow DOM for React mounting
    const reactContainer = document.createElement('div');
    reactContainer.className = 'bsquare-react-root';
    
    // Append React container to shadow DOM first
    this.shadowRoot.appendChild(reactContainer);
    
    // Inject CSS styles into Shadow DOM
    this.injectStyles();

    // Create React root and render inside Shadow DOM
    this.root = createRoot(reactContainer);
    this.root.render(
      React.createElement(React.StrictMode, null,
        React.createElement(App, {
          apiUrl: this.config.apiUrl,
          sessionId: this.config.sessionId,
          theme: this.config.theme,
          primaryColor: this.config.primaryColor,
          apiToken: this.config.apiToken,
          tenantId: this.config.tenantId,
          showNewConversationButton: this.config.showNewConversationButton !== undefined ? this.config.showNewConversationButton : true,
          agentName: this.config.agentName,
          welcomeMessage: this.config.welcomeMessage,
          toolDisplay: this.config.toolDisplay,
          toolLabel: this.config.toolLabel,
          suggestions: this.config.suggestions,
          uiActions: this.config.uiActions,
          onWidgetEvent: (type: string, data: any) => this.sendToHost(type, data),
          hostActions: this.getHostActionsForAgent(),
          onExecuteHostAction: (actionName: string, params: any, meta?: HostActionMeta) => this.executeHostAction(actionName, params, meta),
        })
      )
    );

    // Set up host-to-widget communication
    this.setupHostCommunication();
  }

  private injectFontLink(): void {
    if (typeof document === 'undefined') return;
    const id = 'bsquare-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Geist:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap';
    document.head.appendChild(link);
  }

  private injectStyles(): void {
    if (!this.shadowRoot) return;
    
    // Create style element with complete CSS
    const style = document.createElement('style');
    
    // Inject all widget CSS directly into Shadow DOM
    style.textContent = this.getWidgetCSS();
    this.shadowRoot.appendChild(style);
  }

  private getWidgetCSS(): string {
    return `
/* Global Styles */
*,
*::before,
*::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

/* Brand font stack (loaded into the host document head on mount) */
:host {
  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  all: initial;
  display: block;
}

/* ============================================================
   BSquare design tokens — dark-first brand, scoped to the widget.
   Vars live on the mount root (inherited by the container + children);
   the LIGHT override is keyed on the container's data-theme attribute.
   ============================================================ */
.bsquare-react-root {
  --font-sans: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  --font-display: 'Space Grotesk', 'Geist', ui-sans-serif, system-ui, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', 'Menlo', monospace;

  /* brand palette + signature treatments */
  --blue-300: #86a9f6;
  --blue-400: #5285ec;
  --blue-500: #2a6fdb;
  --green-400: #34c77f;
  --brand-gradient: linear-gradient(135deg, #2a6fdb 0%, #5285ec 100%);
  --shadow-widget: 0 24px 60px -18px rgba(2, 5, 12, 0.7), 0 4px 14px -4px rgba(2, 5, 12, 0.5);
  --radius-md: 9px;
  --radius-lg: 13px;
  --radius-xl: 18px;
  --radius-pill: 999px;

  /* DARK theme (brand default) mapped onto the widget's structural vars */
  --bg-primary: #11161e;
  --bg-secondary: #171d26;
  --text-primary: #f5f8fc;
  --text-secondary: #c7d0db;
  --border-primary: #ffffff1f;
  --accent-primary: #2a6fdb;
  --accent-primary-hover: #5285ec;
  --accent-soft: #2a6fdb24;
  --accent-soft-border: #2a6fdb52;
  --accent-text: #ffffff;
  --shadow-xl: var(--shadow-widget);
}

/* LIGHT theme override (data-theme lives on .bsquare-widget-container) */
.bsquare-widget-container[data-theme='light'] {
  --bg-primary: #ffffff;
  --bg-secondary: #f4f6f9;
  --text-primary: #0d1422;
  --text-secondary: #475467;
  --border-primary: #0d14221f;
  --accent-primary: #2a6fdb;
  --accent-primary-hover: #1f57bb;
  --accent-soft: #2a6fdb14;
  --accent-soft-border: #2a6fdb3d;
  --shadow-xl: 0 24px 60px -18px rgba(13, 20, 34, 0.22), 0 4px 14px -4px rgba(13, 20, 34, 0.1);
}

/* Main Widget Container */
.bsquare-widget-container {
  position: fixed;
  bottom: 20px;
  right: 20px;
  width: 400px;
  max-width: calc(100vw - 40px);
  height: 600px;
  max-height: calc(100vh - 40px);
  background: var(--bg-primary);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-xl);
  border: 1px solid var(--border-primary);
  z-index: 9999;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: var(--font-sans);
  transition: width 0.3s ease, height 0.3s ease, opacity 0.3s ease;
  opacity: 1;
}

.bsquare-widget-container.minimized {
  width: 64px;
  height: 64px;
  border-radius: var(--radius-xl);
  cursor: pointer;
  overflow: visible;
}

/* Minimized launcher — brand-gradient squircle with online dot */
.bsquare-widget-toggle-button {
  position: relative;
  background: var(--brand-gradient);
  color: var(--accent-text);
  border: none;
  width: 64px;
  height: 64px;
  border-radius: var(--radius-xl);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--shadow-widget);
  transition: transform 0.22s cubic-bezier(0.34, 1.32, 0.5, 1), box-shadow 0.22s ease;
}

.bsquare-widget-launch-mark {
  color: #ffffff;
  --mark-cut: #1f57bb;
}

.bsquare-widget-online {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--green-400);
  border: 3px solid #0b0f15;
}

.bsquare-widget-ping {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-xl);
  border: 2px solid var(--blue-400);
  animation: bsquare-ping 2.4s cubic-bezier(0.22, 0.61, 0.36, 1) infinite;
}

@keyframes bsquare-ping {
  0% { transform: scale(1); opacity: 0.5; }
  70%, 100% { transform: scale(1.5); opacity: 0; }
}

.bsquare-widget-toggle-button:hover {
  transform: translateY(-2px) scale(1.04);
}

/* Widget Header — avatar + name/status + actions */
.bsquare-widget-header {
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 11px;
  border-bottom: 1px solid var(--border-primary);
  background: linear-gradient(180deg, rgba(42, 111, 219, 0.07), transparent);
  flex-shrink: 0;
}

.bsquare-widget-avatar {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-md);
  background: var(--brand-gradient);
  color: #ffffff;
  border: 1px solid var(--border-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 14px;
  user-select: none;
}

.bsquare-widget-avatar.sm {
  width: 24px;
  height: 24px;
  font-size: 11px;
}

.bsquare-widget-head-meta {
  flex: 1;
  min-width: 0;
}

.bsquare-widget-name {
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 15px;
  line-height: 1.1;
  letter-spacing: -0.015em;
  color: var(--text-primary);
}

.bsquare-widget-status {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.bsquare-widget-status .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--green-400);
}

.bsquare-widget-header-buttons {
  display: flex;
  align-items: center;
  gap: 4px;
}

.bsquare-widget-header-button {
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 4px;
  border-radius: 50%;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.2s, color 0.2s;
}

.bsquare-widget-header-button:hover {
  background-color: var(--bg-secondary);
  color: var(--text-primary);
}

.bsquare-widget-header-button:active {
  transform: scale(0.95);
}

/* Chat Area */
.bsquare-widget-chat-area {
  flex-grow: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bsquare-widget-messages {
  flex-grow: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  position: relative;
  scrollbar-width: thin;
  scrollbar-color: var(--border-primary) transparent;
}

/* Themed scrollbar (WebKit) — replaces the OS-native one */
.bsquare-widget-messages::-webkit-scrollbar {
  width: 8px;
}

.bsquare-widget-messages::-webkit-scrollbar-track {
  background: transparent;
}

.bsquare-widget-messages::-webkit-scrollbar-thumb {
  background: var(--border-primary);
  border-radius: var(--radius-pill);
}

.bsquare-widget-messages::-webkit-scrollbar-thumb:hover {
  background: var(--text-secondary);
}

/* Confirmation Dialog */
.bsquare-widget-confirmation-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  animation: fadeIn 0.2s ease;
}

@keyframes fadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.bsquare-widget-confirmation-dialog {
  background: var(--bg-primary);
  border-radius: 12px;
  padding: 24px;
  max-width: 320px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
  border: 1px solid var(--border-primary);
  animation: slideIn 0.3s ease;
}

@keyframes slideIn {
  from {
    transform: translateY(-20px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

.bsquare-widget-confirmation-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 12px;
}

.bsquare-widget-confirmation-message {
  font-size: 14px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin-bottom: 20px;
}

.bsquare-widget-confirmation-buttons {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.bsquare-widget-confirmation-button {
  padding: 8px 16px;
  border-radius: 8px;
  border: none;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
}

.bsquare-widget-confirmation-button.cancel {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.bsquare-widget-confirmation-button.cancel:hover {
  background: var(--border-primary);
}

.bsquare-widget-confirmation-button.confirm {
  background: var(--accent-primary);
  color: var(--accent-text);
}

.bsquare-widget-confirmation-button.confirm:hover {
  background: var(--accent-primary-hover);
}

.bsquare-widget-confirmation-button:active {
  transform: scale(0.95);
}

/* Chart Modal */
.bsquare-widget-modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
  animation: fadeIn 0.2s ease;
}

.bsquare-widget-modal {
  background: var(--bg-primary);
  border-radius: 12px;
  border: 1px solid var(--border-primary);
  box-shadow: var(--shadow-xl);
  width: min(920px, calc(100vw - 80px));
  max-height: calc(100vh - 120px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bsquare-widget-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-primary);
}

.bsquare-widget-modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.bsquare-widget-modal-close {
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 18px;
  width: 28px;
  height: 28px;
  border-radius: 6px;
}

.bsquare-widget-modal-close:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.bsquare-widget-modal-body {
  padding: 12px 16px 16px 16px;
  overflow: auto;
  background: var(--bg-primary);
}

.bsquare-widget-chart-wrapper {
  cursor: zoom-in;
}

.bsquare-widget-chart-hint {
  margin-top: 4px;
  color: var(--text-secondary);
  font-size: 10px;
  text-align: right;
  opacity: 0.8;
}

/* Individual Messages */
.bsquare-widget-message {
  max-width: 85%;
  line-height: 1.55;
  word-wrap: break-word;
  font-size: 14px;
  animation: bsquare-msg-in 0.22s cubic-bezier(0.22, 0.61, 0.36, 1);
}

@keyframes bsquare-msg-in {
  from { transform: translateY(6px); opacity: 0.4; }
  to { transform: none; opacity: 1; }
}

/* user = accent-soft bubble, right-aligned */
.bsquare-widget-message.user {
  background: var(--accent-soft);
  border: 1px solid var(--accent-soft-border);
  color: var(--text-primary);
  align-self: flex-end;
  padding: 9px 13px;
  border-radius: 14px 14px 4px 14px;
}

/* agent turn = small brand avatar + plain content bubble */
.bsquare-widget-message.assistant {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  align-self: flex-start;
  max-width: 100%;
  background: none;
  border: none;
  padding: 0;
}

.bsquare-widget-bubble {
  flex: 1;
  min-width: 0;
  padding-top: 2px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--text-secondary);
}

.bsquare-widget-bubble > :first-child { margin-top: 0; }
.bsquare-widget-bubble > :last-child { margin-bottom: 0; }
.bsquare-widget-bubble strong { color: var(--text-primary); font-weight: 600; }

.bsquare-widget-inline-code {
  font-family: var(--font-mono);
  font-size: 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--blue-300);
}

.bsquare-widget-pre {
  background: #0a0e14;
  border: 1px solid var(--border-primary);
  padding: 10px 12px;
  border-radius: var(--radius-md);
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  color: #c7d0db;
}

/* Run failure notice */
.bsquare-widget-error {
  color: var(--text-secondary); font-size: 13.5px;
  border-left: 2px solid #e5484d; padding-left: 9px;
}

/* A2UI surfaces (agent-rendered UI, basic catalog) */
.bsquare-widget-bubble:has(> .a2ui-surface) { width: 100%; }
/* An agent row is align-self: flex-start (shrink-to-fit), so the bubble's 100% was 100% of a
   shrink-wrapped row. Rows holding a surface stretch to the chat column; text rows are unchanged. */
.bsquare-widget-message.assistant:has(> .bsquare-widget-bubble > .a2ui-surface) { align-self: stretch; width: 100%; }
.a2ui-surface { display: flex; flex-direction: column; gap: 8px; width: 100%; font-size: 13.5px; }
.a2ui-row, .a2ui-column, .a2ui-list { gap: 8px; min-width: 0; }
.a2ui-text { margin: 0; color: var(--text-primary); line-height: 1.4; }
.a2ui-text-h1, .a2ui-text-h2, .a2ui-text-h3, .a2ui-text-h4, .a2ui-text-h5 {
  font-family: var(--font-display); font-weight: 600; letter-spacing: -0.01em;
}
.a2ui-text-h1 { font-size: 20px; } .a2ui-text-h2 { font-size: 18px; } .a2ui-text-h3 { font-size: 16px; }
.a2ui-text-h4 { font-size: 14.5px; } .a2ui-text-h5 { font-size: 13.5px; }
.a2ui-text-caption { font-size: 12px; color: var(--text-secondary); }
.a2ui-card {
  border: 1px solid var(--border-primary); border-radius: var(--radius-md);
  background: var(--bg-secondary); padding: 10px 12px; min-width: 0;
}
.a2ui-image { display: block; max-width: 100%; border-radius: var(--radius-md); }
.a2ui-image-icon { width: 24px; height: 24px; }
.a2ui-image-avatar { width: 36px; height: 36px; border-radius: 50%; }
.a2ui-image-smallFeature { width: 64px; height: 64px; }
.a2ui-image-mediumFeature { width: 100%; max-height: 160px; }
.a2ui-image-largeFeature, .a2ui-image-header { width: 100%; max-height: 220px; }
.a2ui-divider { border: none; border-top: 1px solid var(--border-primary); margin: 2px 0; width: 100%; }
.a2ui-divider-vertical { border-top: none; border-left: 1px solid var(--border-primary); width: auto; align-self: stretch; margin: 0 2px; }
.a2ui-button {
  font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
  border-radius: var(--radius-md); padding: 6px 11px; border: 1px solid var(--border-primary);
  background: transparent; color: var(--text-primary); transition: background 0.15s, border-color 0.15s;
}
.a2ui-button .a2ui-text { color: inherit; font-size: inherit; }
.a2ui-button:hover { border-color: var(--accent-soft-border); background: var(--accent-soft); }
.a2ui-button-primary { background: var(--accent-primary); border-color: var(--accent-primary); color: var(--accent-text); }
.a2ui-button-primary:hover { background: var(--accent-primary-hover); border-color: var(--accent-primary-hover); }
.a2ui-button-borderless { border-color: transparent; color: var(--accent-primary-hover); padding-inline: 6px; }
.a2ui-field { display: flex; flex-direction: column; gap: 4px; }
.a2ui-field-label { font-size: 12px; color: var(--text-secondary); }
.a2ui-field input, .a2ui-field textarea {
  font: inherit; font-size: 13px; padding: 7px 9px; border-radius: var(--radius-md);
  border: 1px solid var(--border-primary); background: var(--bg-primary); color: var(--text-primary);
}
.a2ui-checkbox { display: flex; align-items: center; gap: 8px; color: var(--text-primary); }
.a2ui-field input:focus-visible, .a2ui-choice input:focus-visible, .a2ui-chip:focus-visible, .a2ui-slider input:focus-visible {
  outline: 2px solid var(--accent-primary); outline-offset: 2px;
}
.a2ui-field input[type='date'], .a2ui-field input[type='time'], .a2ui-field input[type='datetime-local'] { color-scheme: dark; min-width: 0; }
.bsquare-widget-container[data-theme='light'] .a2ui-field input { color-scheme: light; }
.a2ui-choice { border: none; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.a2ui-choice legend { padding: 0; margin-bottom: 6px; }
.a2ui-choice-options { display: flex; flex-direction: column; gap: 6px; }
.a2ui-choice-chips .a2ui-choice-options { flex-direction: row; flex-wrap: wrap; }
.a2ui-choice-option { display: flex; align-items: center; gap: 8px; color: var(--text-primary); cursor: pointer; }
.a2ui-choice-option input, .a2ui-checkbox input, .a2ui-slider input { accent-color: var(--accent-primary); }
.a2ui-choice-option:has(input:disabled) { cursor: default; opacity: 0.7; }
.a2ui-chip {
  font: inherit; font-size: 12.5px; cursor: pointer; padding: 5px 11px; border-radius: var(--radius-pill);
  border: 1px solid var(--border-primary); background: transparent; color: var(--text-primary);
  transition: background 0.15s, border-color 0.15s;
}
/* Hover for unselected chips only; a selected chip keeps its solid fill and gets its own hover. */
.a2ui-chip:hover:not(:disabled):not([aria-pressed='true']) { border-color: var(--accent-soft-border); background: var(--accent-soft); }
.a2ui-chip[aria-pressed='true'] { background: var(--accent-primary); border-color: var(--accent-primary); color: var(--accent-text); }
.a2ui-chip[aria-pressed='true']:hover:not(:disabled) { background: var(--accent-primary-hover); border-color: var(--accent-primary-hover); }
.a2ui-chip:disabled { cursor: default; opacity: 0.7; }
.a2ui-slider-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.a2ui-slider-value { margin-left: auto; font-family: var(--font-mono); font-size: 12px; color: var(--text-primary); }
.a2ui-slider input[type='range'] { width: 100%; padding: 0; border: none; background: transparent; cursor: pointer; }
.a2ui-slider input[type='range']:disabled { cursor: default; opacity: 0.6; }
.a2ui-tabs { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
/* The tab list scrolls sideways, so tabs must fit its box exactly: no negative margin (that
   overflowed by 1px vertically) and an inset focus ring (an outset one was clipped). */
.a2ui-tablist {
  display: flex; gap: 2px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
  border-bottom: 1px solid var(--border-primary);
}
.a2ui-tablist::-webkit-scrollbar { display: none; }
.a2ui-tab {
  flex: 0 0 auto; font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
  padding: 6px 10px; border: none; background: transparent; color: var(--text-secondary);
  border-radius: var(--radius-md) var(--radius-md) 0 0;
}
.a2ui-tab:hover { color: var(--text-primary); background: var(--accent-soft); }
.a2ui-tab[aria-selected='true'] { color: var(--text-primary); box-shadow: inset 0 -2px 0 var(--accent-primary); }
.a2ui-tab:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: -2px; }
.a2ui-tabpanel { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.a2ui-tabpanel[hidden] { display: none; }
.a2ui-tabpanel:focus-visible, .a2ui-modal-trigger:focus-visible, .a2ui-modal-close:focus-visible,
.a2ui-carousel-button:focus-visible, .a2ui-modal:focus-visible {
  outline: 2px solid var(--accent-primary); outline-offset: 2px;
}
.a2ui-modal-trigger { display: flex; flex-direction: column; min-width: 0; }
.a2ui-modal-trigger[role='button'] { cursor: pointer; border-radius: var(--radius-md); }
/* A non-Button trigger's own content is inert: clicks fall through to the wrapper (the one control). */
.a2ui-modal-trigger-content { display: flex; flex-direction: column; min-width: 0; pointer-events: none; }
/* Modal: anchored to the chat panel (.bsquare-widget-container), never the host page */
.a2ui-modal-overlay {
  position: absolute; inset: 0; z-index: 1100; display: flex; align-items: center; justify-content: center;
  padding: 16px; background: rgba(0, 0, 0, 0.5); backdrop-filter: blur(2px); animation: fadeIn 0.2s ease;
}
.a2ui-modal-overlay-fixed { position: fixed; }
.a2ui-modal {
  position: relative; width: 100%; max-height: 100%; overflow-y: auto; overscroll-behavior: contain;
  background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-primary);
  border-radius: var(--radius-lg); box-shadow: var(--shadow-xl); padding: 14px 16px; font-size: 13.5px;
}
.a2ui-modal-body { display: flex; flex-direction: column; gap: 8px; padding-right: 24px; }
.a2ui-modal-close {
  position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border: none; border-radius: var(--radius-md);
  background: none; color: var(--text-secondary); font-size: 18px; line-height: 1; cursor: pointer;
}
.a2ui-modal-close:hover { background: var(--bg-secondary); color: var(--text-primary); }
/* Horizontal List: carousel showing most of one card plus a peek of the next */
.a2ui-carousel { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.a2ui-carousel-track {
  position: relative; display: flex; flex-direction: row; overflow-x: auto; scroll-snap-type: x mandatory;
  scroll-behavior: smooth; overscroll-behavior-x: contain; scrollbar-width: none;
}
.a2ui-carousel-track::-webkit-scrollbar { display: none; }
.a2ui-carousel-item { flex: 0 0 85%; min-width: 0; display: flex; flex-direction: column; scroll-snap-align: start; }
.a2ui-carousel-item > * { flex: 1 1 auto; }
.a2ui-carousel-controls { display: flex; justify-content: flex-end; gap: 6px; }
.a2ui-carousel-button {
  width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 18px; line-height: 1; cursor: pointer; border-radius: var(--radius-pill);
  border: 1px solid var(--border-primary); background: var(--bg-secondary); color: var(--text-primary);
  transition: background 0.15s, border-color 0.15s, opacity 0.15s;
}
.a2ui-carousel-button:hover:not(:disabled) { border-color: var(--accent-soft-border); background: var(--accent-soft); }
.a2ui-carousel-button:disabled { cursor: default; opacity: 0.35; }
/* BSquare extensions: Rating (read-only stars) and Stepper (− value +) */
.a2ui-rating { display: inline-flex; align-items: center; gap: 5px; line-height: 1; }
.a2ui-stars { display: inline-flex; gap: 1px; font-size: 14px; }
.a2ui-star-full { color: var(--accent-primary); }
.a2ui-star-empty { color: var(--border-primary); }
.a2ui-star-half {
  background: linear-gradient(90deg, var(--accent-primary) 50%, var(--border-primary) 50%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.a2ui-rating-count { font-size: 12px; color: var(--text-secondary); }
.a2ui-stepper { display: inline-flex; flex-direction: column; gap: 4px; }
.a2ui-stepper-controls {
  display: inline-flex; align-items: center; align-self: flex-start;
  border: 1px solid var(--border-primary); border-radius: var(--radius-pill); background: var(--bg-primary);
}
.a2ui-stepper-button {
  width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 16px; line-height: 1; cursor: pointer; border: none; border-radius: var(--radius-pill);
  background: transparent; color: var(--text-primary); transition: background 0.15s;
}
.a2ui-stepper-button:hover:not(:disabled) { background: var(--accent-soft); }
.a2ui-stepper-button:disabled { cursor: default; opacity: 0.35; }
.a2ui-stepper-button:focus-visible { outline: 2px solid var(--accent-primary); outline-offset: 1px; }
.a2ui-stepper-value { min-width: 24px; text-align: center; font-family: var(--font-mono); font-size: 12.5px; color: var(--text-primary); }
@media (prefers-reduced-motion: reduce) {
  .a2ui-carousel-track { scroll-behavior: auto; }
  .a2ui-modal-overlay { animation: none; }
}
.bsquare-widget-message.user.action { font-size: 12.5px; opacity: 0.85; }
.bsquare-widget-message.user.action::before { content: '▸ '; }

/* host-action / tool card (mono) */
.bsquare-widget-tool {
  border: 1px solid var(--border-primary);
  border-radius: var(--radius-md);
  background: var(--bg-secondary);
  overflow: hidden;
  max-width: 100%;
}

.bsquare-widget-tool .top {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 11px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.bsquare-widget-tool .ic { display: flex; color: var(--blue-300); }
.bsquare-widget-tool .fn { color: var(--text-primary); }
.bsquare-widget-tool .ok { margin-left: auto; display: flex; color: var(--green-400); }

.bsquare-widget-tool .res {
  border-top: 1px solid var(--border-primary);
  padding: 8px 11px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-secondary);
  background: #0a0e14;
  white-space: pre-wrap;
  word-break: break-word;
}

.bsquare-widget-tool .res .arrow { color: var(--green-400); margin-right: 4px; }

.tool-action-name {
  font-family: var(--font-mono);
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.8;
}

.bsquare-widget-message em {
  color: var(--text-secondary);
  font-style: italic;
}

/* Starter-prompt suggestion chips (shown above the composer until the chat starts) */
.bsquare-widget-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  padding: 0 16px 10px;
  flex-shrink: 0;
}

.bsquare-widget-chip {
  font-family: var(--font-sans);
  font-size: 12px;
  color: var(--accent-primary);
  background: var(--accent-soft);
  border: 1px solid var(--accent-soft-border);
  padding: 6px 11px;
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}

.bsquare-widget-chip:hover {
  border-color: var(--accent-primary);
}

.bsquare-widget-chip:active {
  transform: scale(0.97);
}

/* "Powered by BSquare" footer */
.bsquare-widget-powered {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 8px 0 10px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  color: var(--text-secondary);
  opacity: 0.7;
  flex-shrink: 0;
}

/* Input Form */
.bsquare-widget-input-form {
  padding: 12px 16px;
  border-top: 1px solid var(--border-primary);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.bsquare-widget-input {
  flex-grow: 1;
  padding: 10px 14px;
  border: 1px solid var(--border-primary);
  border-radius: 20px;
  background-color: var(--bg-secondary);
  color: var(--text-primary);
  outline: none;
  font-size: 14px;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.bsquare-widget-input:focus {
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.bsquare-widget-input:disabled {
  background-color: var(--bg-secondary);
  cursor: not-allowed;
}

.bsquare-widget-send-button {
  background: var(--accent-primary);
  color: var(--accent-text);
  border: none;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-md);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color 0.2s ease, transform 0.1s ease;
}

.bsquare-widget-send-button:hover {
  background: var(--accent-primary-hover);
}

.bsquare-widget-send-button:active {
  transform: scale(0.95);
}

.bsquare-widget-send-button:disabled {
  background: var(--border-primary);
  color: var(--text-secondary);
  cursor: not-allowed;
  transform: scale(1);
}

/* Typing Indicator Animation */
.typing-indicator {
  display: flex;
  align-items: center;
  gap: 4px;
}

.typing-indicator span {
  height: 8px;
  width: 8px;
  background-color: var(--text-secondary);
  border-radius: 50%;
  animation: typing 1.4s infinite ease-in-out both;
}

.typing-indicator span:nth-child(1) {
  animation-delay: -0.32s;
}

.typing-indicator span:nth-child(2) {
  animation-delay: -0.16s;
}

@keyframes typing {
  0%, 80%, 100% {
    transform: scale(0.8);
    opacity: 0.5;
  }
  40% {
    transform: scale(1);
    opacity: 1;
  }
}
`;
  }

  private async loadExternalCSS(): Promise<void> {
    if (!this.shadowRoot) return;
    
    // Try to find the CSS file that was built with the widget
    const cssLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .filter(link => (link as HTMLLinkElement).href.includes('ltc-ally-assistant'));
    
    if (cssLinks.length > 0) {
      const cssLink = cssLinks[0] as HTMLLinkElement;
      
      try {
        const response = await fetch(cssLink.href);
        const cssText = await response.text();
        
        const style = document.createElement('style');
        style.textContent = cssText;
        this.shadowRoot.appendChild(style);
      } catch (error) {
        console.warn('Failed to fetch external CSS:', error);
      }
    }
  }

  // Host Communication Methods
  private setupHostCommunication(): void {
    if (!this.container) return;

    // Listen for messages from host to widget
    const messageHandler = (event: CustomEvent) => {
      if (this.isDestroyed) return;
      
      const message = event.detail as HostMessage;
      this.handleHostMessage(message);
    };

    this.container.addEventListener('bsquare-host-message', messageHandler as EventListener);
  }

  private handleHostMessage(message: HostMessage): void {
    const { type, data } = message;

    // Call registered handler for this message type
    const handler = this.hostMessageHandlers.get(type);
    if (handler) {
      handler(data);
    }

    // Call global callback if provided
    if (this.config.onHostMessage) {
      this.config.onHostMessage({ type, data });
    }
  }

  public sendToHost(type: string, data?: any): void {
    if (!this.container || this.isDestroyed) return;

    const event = new CustomEvent('bsquare-widget-message', {
      bubbles: true,
      composed: true,
      detail: {
        type,
        data,
        timestamp: Date.now()
      }
    });

    this.container.dispatchEvent(event);
  }

  public onHostMessage(type: string, handler: (data: any) => void): void {
    this.hostMessageHandlers.set(type, handler);
  }

  public sendMessageToWidget(type: string, data?: any): void {
    if (!this.container || this.isDestroyed) return;

    const event = new CustomEvent('bsquare-host-message', {
      detail: {
        type,
        data,
        timestamp: Date.now()
      }
    });

    this.container.dispatchEvent(event);
  }

  // Host Actions Methods
  private getHostActionsForAgent(): any[] {
    return Array.from(this.hostActions.values()).map(action => ({
      name: action.name,
      description: action.description,
      parameters: action.parameters
    }));
  }

  /** The cursor, created on first use; null once the widget is unmounted. */
  private getCursor(): AgentCursor | null {
    if (this.isDestroyed) return null;
    if (!this.cursor) {
      this.cursor = new AgentCursor({
        label: this.config.agentName || 'Assistant',
        primaryColor: this.config.primaryColor,
        // Glide out of the visible widget (the open panel or the launcher button).
        origin: () => this.shadowRoot?.querySelector('.bsquare-widget-container') ?? this.container,
      });
    }
    return this.cursor;
  }

  /** A selector or element to a connected element, or null. Never throws. */
  private findElement(target: unknown): Element | null {
    let el: unknown = target;
    if (typeof target === 'string') {
      try {
        el = document.querySelector(target);
      } catch {
        return null; // invalid selector
      }
    }
    return el instanceof Element && el.isConnected ? el : null;
  }

  /** Point the agent cursor at the action's target, if it has one that resolves. */
  private async showActionTarget(action: HostAction, params: any, meta?: HostActionMeta): Promise<void> {
    if (this.isDestroyed || this.config.agentCursor === false || !action.target) return;
    let el: Element | null = null;
    try {
      el = this.findElement(typeof action.target === 'function' ? action.target(params) : action.target);
    } catch {
      return; // a target function that throws must not stop the action
    }
    if (!el) return;
    if (meta?.source === 'user') {
      this.getCursor()?.pulse(el);
      return;
    }
    await this.getCursor()?.pointAt(el);
  }

  /** Move the agent cursor to an element (or the first match of a selector) and pulse it.
   *  Resolves when the cursor has arrived; resolves at once if nothing matches. */
  public pointAt(target: Element | string, opts?: PointOptions): Promise<void> {
    if (this.isDestroyed) return Promise.resolve();
    const el = this.findElement(target);
    const cursor = this.getCursor();
    if (!el || !cursor) return Promise.resolve();
    return cursor.pointAt(el, opts);
  }

  private async executeHostAction(actionName: string, params: any, meta?: HostActionMeta): Promise<any> {
    const action = this.hostActions.get(actionName);
    if (!action) {
      throw new Error(`Host action '${actionName}' not found`);
    }

    try {
      // Log the action execution
      this.sendToHost('host-action-executing', { 
        action: actionName, 
        params 
      });

      // Show the user where the agent is about to act. Bounded (≤ 800 ms) and never throws.
      await this.showActionTarget(action, params, meta);
      // The widget may have been unmounted while the cursor moved: don't act on the page then.
      if (this.isDestroyed) throw new Error('Widget was unmounted');

      const result = await action.handler(params);
      
      // Log successful completion
      this.sendToHost('host-action-completed', { 
        action: actionName, 
        params, 
        result 
      });

      return result;
    } catch (error) {
      // Log error
      this.sendToHost('host-action-error', { 
        action: actionName, 
        params, 
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  }

  public registerHostAction(action: HostAction): void {
    this.hostActions.set(action.name, action);
    
    // Notify widget about new action availability
    this.sendToHost('host-actions-updated', {
      actions: this.getHostActionsForAgent()
    });
  }

  public unregisterHostAction(actionName: string): void {
    this.hostActions.delete(actionName);
    
    // Notify widget about action removal
    this.sendToHost('host-actions-updated', {
      actions: this.getHostActionsForAgent()
    });
  }

  public getAvailableHostActions(): string[] {
    return Array.from(this.hostActions.keys());
  }

  public getWidgetInfo(): any {
    return {
      mounted: !!this.root,
      config: { ...this.config, onHostMessage: undefined, hostActions: undefined }, // Exclude functions
      containerId: this.container?.id,
      isDestroyed: this.isDestroyed,
      availableHostActions: this.getAvailableHostActions()
    };
  }

  unmount(): void {
    this.isDestroyed = true;
    this.hostMessageHandlers.clear();
    this.cursor?.destroy();
    this.cursor = null;
    
    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
    if (this.container && this.container.parentNode) {
      this.container.parentNode.removeChild(this.container);
      this.container = null;
    }
    this.shadowRoot = null;
  }

  updateConfig(newConfig: Partial<BSquareAssistantConfig>): void {
    this.config = { ...this.config, ...newConfig };
    if (this.root && this.container) {
      // Re-render with new config
      this.root.render(
        React.createElement(React.StrictMode, null,
          React.createElement(App, {
            apiUrl: this.config.apiUrl,
            sessionId: this.config.sessionId,
            theme: this.config.theme
          })
        )
      );
    }
  }
}

// Export for UMD build
declare global {
  interface Window {
    BSquareAssistant: typeof BSquareAssistant;
  }
}

// Directly assign to window and export as default
if (typeof window !== 'undefined') {
  window.BSquareAssistant = BSquareAssistant;
}

// Export as both default and named export to ensure webpack picks it up correctly
export { BSquareAssistant };
export default BSquareAssistant;
