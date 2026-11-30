import { useState, useCallback, useEffect, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { getSessionManager, StoredMessage } from '../utils/sessionManager';
import {
  A2UI_EVENT_NAME,
  A2UIAction,
  SurfaceState,
  extractMessages,
  formatActionMessage,
  setAtPointer,
  toSurfaceOp,
} from '../a2ui/surface';

export interface Message {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  message_id: string;
  toolName?: string;
  /** Text shown in the chat instead of `content` (e.g. for A2UI action messages). */
  display?: string;
  /** Widget-generated failure notice; shown in the chat, never sent to the agent. */
  error?: boolean;
  /** Recorded locally (e.g. a directly-run UI action's result card); never sent to the agent. */
  localOnly?: boolean;
  uiBlock?:
    | { type: 'chart'; spec: any }
    | { type: 'a2ui'; surface: SurfaceState };
}

const isA2UIMessage = (m: Message) => m.uiBlock?.type === 'a2ui';

/** Generic on purpose: backend error text can leak internals onto the host page. */
export const RUN_ERROR_TEXT = "Sorry, something went wrong and I couldn't finish that. Please try again.";

/** Apply A2UI server messages to the chat: each surface lives in its own message. */
export function applyA2UIMessages(prev: Message[], payload: any, newId: () => string = uuidv4): Message[] {
  let next = prev;
  for (const raw of extractMessages(payload)) {
    const op = toSurfaceOp(raw);
    if (!op) continue;
    if (op.op === 'create') {
      const exists = next.some(m => isA2UIMessage(m) && (m.uiBlock as any).surface.surfaceId === op.surface.surfaceId);
      if (exists) {
        console.warn('[a2ui] createSurface for existing surface ignored:', op.surface.surfaceId);
        continue;
      }
      next = [...next, { role: 'assistant', content: '', message_id: newId(), uiBlock: { type: 'a2ui', surface: op.surface } }];
    } else if (op.op === 'update') {
      next = next.map(m =>
        isA2UIMessage(m) && (m.uiBlock as any).surface.surfaceId === op.surfaceId
          ? { ...m, uiBlock: { type: 'a2ui', surface: op.update((m.uiBlock as any).surface) } }
          : m,
      );
    } else {
      next = next.filter(m => !(isA2UIMessage(m) && (m.uiBlock as any).surface.surfaceId === op.surfaceId));
    }
  }
  return next;
}

interface RunAgentInput {
  thread_id: string;
  run_id: string;
  messages: Array<{
    role: 'user' | 'assistant' | 'tool';
    content: string;
    id: string;
  }>;
  tools: any[];
  context: any[];
  state: any;
  forwardedProps: any;
}

/** Who started a host action: the agent (a tool call) or the user (a click in a card). */
export interface HostActionMeta {
  source: 'agent' | 'user';
}

export interface UseAGUIOptions {
  /** See `uiActions` in mountAgent's config. Default 'direct'. */
  uiActions?: 'direct' | 'agent';
}

export const useAGUI = (apiUrl: string, apiToken?: string, tenantId?: string, hostActions?: any[], onExecuteHostAction?: (actionName: string, params: any, meta?: HostActionMeta) => Promise<any>, options?: UseAGUIOptions) => {
  const uiActions = options?.uiActions ?? 'direct';
  const sessionManager = getSessionManager(tenantId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);
  const toolCallDataRef = useRef<Record<string, { name: string; args: string; messageId: string }>>({});
  const backendToolResultsRef = useRef<Record<string, string>>({});

  // Load messages from session on mount
  useEffect(() => {
    const storedMessages = sessionManager.loadMessages();
    if (storedMessages.length > 0) {
      setMessages(storedMessages as Message[]);
      console.log(`🔄 Restored ${storedMessages.length} messages from session`);
    }
    setSessionRestored(true);
  }, []);

  // Save messages to session whenever they change
  useEffect(() => {
    if (sessionRestored && messages.length > 0) {
      const storedMessages: StoredMessage[] = messages.map(msg => ({
        ...msg,
        timestamp: Date.now()
      }));
      sessionManager.saveMessages(storedMessages);
    }
  }, [messages, sessionRestored]);

  const sendMessage = useCallback(async (content: string, opts?: { display?: string }) => {
    const userMessage: Message = {
      role: 'user',
      content,
      message_id: uuidv4(),
      ...(opts?.display ? { display: opts.display } : {})
    };

    setMessages(prev => [...prev, userMessage]);
    setIsLoading(true);

    let runEnded = false;
    const reportFailure = (detail: unknown) => {
      console.error('AG-UI run failed:', detail);
      runEnded = true;
      setMessages(prev => [...prev, { role: 'assistant', content: RUN_ERROR_TEXT, message_id: uuidv4(), error: true }]);
      setIsLoading(false);
    };

    try {
      // A2UI surfaces are client-side UI state, not conversation turns.
      const aguiMessages = [...messages, userMessage].filter(msg => !isA2UIMessage(msg) && !msg.error && !msg.localOnly).map(msg => {
        const aguiMsg: any = {
          role: msg.role as 'user' | 'assistant' | 'tool',
          content: msg.content,
          id: msg.message_id
        };
        
        // Include toolCallId as top-level property for tool messages per AG-UI spec
        if (msg.role === 'tool' && (msg as any).tool?.toolCallId) {
          aguiMsg.toolCallId = (msg as any).tool.toolCallId;
        }
        
        // Include tool_calls for assistant messages with tool calls
        if (msg.role === 'assistant' && (msg as any).tool_calls) {
          aguiMsg.tool_calls = (msg as any).tool_calls;
        }
        
        return aguiMsg;
      });

      // Debug: log message history being sent
      console.log('📤 Sending message history to backend:');
      aguiMessages.forEach((msg, i) => {
        if (msg.role === 'tool') {
          console.log(`  [${i}] tool: "${msg.content?.substring(0, 60)}..." toolCallId=${msg.toolCallId}`);
        } else if (msg.tool_calls) {
          console.log(`  [${i}] assistant with ${msg.tool_calls.length} tool_calls:`, msg.tool_calls.map((tc: any) => tc.function?.name));
        } else {
          console.log(`  [${i}] ${msg.role}: "${msg.content?.substring(0, 60)}..."`);
        }
      });

      // Don't send host actions as tools to backend - they're handled via state communication now
      const aguiTools: any[] = [];

      const currentThreadId = sessionManager.getThreadId();
      const currentRunId = uuidv4();
      
      const requestBody: RunAgentInput = {
        thread_id: currentThreadId,
        run_id: currentRunId,
        messages: aguiMessages,
        tools: aguiTools,
        context: [],
        state: {
          api_token: apiToken || null,
          pending_host_action: null,
          host_action_result: null
        },
        forwardedProps: {}
      };

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream'
      };

      // Add Authorization header if API token is provided
      if (apiToken) {
        headers['Authorization'] = `Bearer ${apiToken}`;
      }

      // Add X-Tenant-ID header if tenant ID is provided
      if (tenantId) {
        headers['X-Tenant-ID'] = tenantId;
      }

      const response = await fetch(`${apiUrl}/agent`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Failed to get response reader');
      }

      let assistantMessage = '';
      let currentMessageId = uuidv4();

      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const eventData = JSON.parse(line.slice(6));
              
              // Log all events to debug ordering
              if (['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT'].includes(eventData.type)) {
                console.log(`📡 Event: ${eventData.type}`, eventData.toolCallId || eventData.toolCallName);
              }
              
              if (eventData.type === 'TEXT_MESSAGE_CONTENT') {
                assistantMessage += eventData.delta || '';
                
                setMessages(prev => {
                  const newMessages = [...prev];
                  const lastMessage = newMessages[newMessages.length - 1];
                  
                  if (lastMessage && lastMessage.role === 'assistant' && lastMessage.message_id === currentMessageId) {
                    lastMessage.content = assistantMessage;
                  } else {
                    newMessages.push({
                      role: 'assistant',
                      content: assistantMessage,
                      message_id: currentMessageId
                    });
                  }
                  
                  return newMessages;
                });
              }

              // Handle tool calls (host actions) - collect tool info
              if (eventData.type === 'TOOL_CALL_START' && eventData.toolCallId && eventData.toolCallName) {
                console.log('🔍 TOOL_CALL_START received:', eventData.toolCallName, eventData.toolCallId);
                // Store tool call info for when we get the arguments
                const messageId = uuidv4();
                toolCallDataRef.current[eventData.toolCallId] = {
                  name: eventData.toolCallName,
                  args: '',
                  messageId: messageId
                };

                console.log('🔍 Stored tool data. All tool data now:', Object.keys(toolCallDataRef.current));
                
                // Add tool call message to conversation history
                setMessages(prev => [...prev, {
                  role: 'assistant',
                  content: '',
                  message_id: messageId,
                  tool_calls: [{
                    id: eventData.toolCallId,
                    type: 'function',
                    function: {
                      name: eventData.toolCallName,
                      arguments: ''
                    }
                  }]
                } as any]);
              }
              
              if (eventData.type === 'TOOL_CALL_ARGS') {
                // Accumulate arguments and update the tool call message
                if (toolCallDataRef.current[eventData.toolCallId]) {
                  toolCallDataRef.current[eventData.toolCallId].args += eventData.delta || '';

                  // Update the assistant message with accumulated arguments
                  const toolData = toolCallDataRef.current[eventData.toolCallId];
                  if (toolData && toolData.messageId) {
                    setMessages(prev => prev.map(msg => {
                      if (msg.message_id === toolData.messageId) {
                        const updatedMsg = { ...msg } as any;
                        if (updatedMsg.tool_calls && updatedMsg.tool_calls[0]) {
                          updatedMsg.tool_calls[0].function.arguments = toolData.args;
                        }
                        return updatedMsg;
                      }
                      return msg;
                    }));
                  }
                }
              }
              
              // Handle backend tool results
              if (eventData.type === 'TOOL_CALL_RESULT') {
                console.log('🔍 TOOL_CALL_RESULT received:', eventData.toolCallId);
                const toolData = toolCallDataRef.current[eventData.toolCallId];

                console.log('🔍 Tool data lookup:', {
                  toolCallId: eventData.toolCallId,
                  hasToolData: !!toolData,
                  toolName: toolData?.name,
                  allToolData: Object.keys(toolCallDataRef.current)
                });

                if (toolData) {
                  // Check if this is a host action
                  const matchingHostAction = hostActions?.find(action => action.name === toolData.name);

                  console.log('🔍 Host action check:', {
                    toolName: toolData.name,
                    isHostAction: !!matchingHostAction,
                    hasHostActions: !!hostActions,
                    hostActionCount: hostActions?.length
                  });

                  if (matchingHostAction && onExecuteHostAction) {
                    // Host action - store backend result for later use in TOOL_CALL_END
                    console.log(`📥 Storing backend result for host action ${toolData.name}`);
                    backendToolResultsRef.current[eventData.toolCallId] = eventData.content || '';
                  } else {
                    // Regular backend tool - add message immediately
                    console.log(`📥 Adding backend tool result for ${toolData.name}`);
                    setMessages(prev => [...prev, {
                      role: 'tool',
                      content: eventData.content || '',
                      message_id: uuidv4(),
                      toolName: toolData.name,
                      tool: {
                        toolCallId: eventData.toolCallId
                      }
                    } as any]);
                  }
                } else {
                  console.warn('⚠️ TOOL_CALL_RESULT received but no tool data found for:', eventData.toolCallId);
                }
                
                // Clean up tool data after processing result
                if (toolCallDataRef.current[eventData.toolCallId]) {
                  delete toolCallDataRef.current[eventData.toolCallId];
                  console.log('🧹 Cleaned up tool data for:', eventData.toolCallId);
                }
              }
              
              if (eventData.type === 'TOOL_CALL_END' && onExecuteHostAction && hostActions) {
                const toolData = toolCallDataRef.current[eventData.toolCallId];
                if (toolData) {
                  // Check if this backend tool name matches any registered host action
                  const matchingHostAction = hostActions.find(action => action.name === toolData.name);
                  
                  if (matchingHostAction && onExecuteHostAction) {
                    try {
                      const toolArgsRaw = JSON.parse(toolData.args || '{}');
                      // Normalize args shape: unwrap { args: [...] } produced by some tool callers
                      let normalizedArgs: any = toolArgsRaw;
                      if (normalizedArgs && Array.isArray(normalizedArgs.args)) {
                        if (normalizedArgs.args.length === 1) {
                          normalizedArgs = normalizedArgs.args[0];
                        } else {
                          normalizedArgs = { args: normalizedArgs.args };
                        }
                      }

                      // Auto-map legacy chart arg shapes to { spec } for render_chart
                      if (toolData.name === 'render_chart') {
                        const buildSpecFromLegacy = (obj: any) => {
                          if (!obj || typeof obj !== 'object') return null;
                          // Case A: { spec } wrapper
                          if (obj.spec && typeof obj.spec === 'object') return obj.spec;
                          // Case B: already the documented shape — { type, data: [{x,y}] }
                          if ((obj.type === 'bar' || obj.type === 'line') && Array.isArray(obj.data) && obj.data.length > 0 &&
                              obj.data[0] && typeof obj.data[0] === 'object' && 'x' in obj.data[0] && 'y' in obj.data[0]) {
                            return obj;
                          }
                          return null;
                        };

                        const legacySpec = buildSpecFromLegacy(normalizedArgs);
                        if (!normalizedArgs.spec && legacySpec) {
                          normalizedArgs = { spec: legacySpec };
                        }
                      }
                      
                      console.log(`🔧 useAGUI: Executing host action: ${toolData.name}`, normalizedArgs);
                      const result = await onExecuteHostAction(toolData.name, normalizedArgs, { source: 'agent' });
                      console.log(`🔧 useAGUI: Host action ${toolData.name} completed:`, result);
                      
                      // Send host action result back to backend
                      try {
                        console.log(`Sending host action result to backend: ${eventData.toolCallId}`, result);
                        await fetch(`${apiUrl}/host-action-result`, {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(apiToken ? { 'Authorization': `Bearer ${apiToken}` } : {}),
                            ...(tenantId ? { 'X-Tenant-ID': tenantId } : {})
                          },
                          body: JSON.stringify({
                            toolCallId: eventData.toolCallId,
                            toolName: toolData.name,
                            result: result,
                            success: true
                          })
                        });
                      } catch (error) {
                        console.error('Failed to send host action result to backend:', error);
                      }
                      
                      // Determine if the result requests a custom UI block (chart)
                      const tryGetChartSpec = (res: any) => {
                        if (!res || typeof res !== 'object') return null;
                        // Flatten common nesting: { success, result: {...} }
                        const eff = (res.success && res.result && typeof res.result === 'object') ? res.result : res;
                        // Shape 1: { type: 'chart', spec: {...} }
                        if (eff.type === 'chart' && eff.spec) return eff.spec;
                        // Shape 2: { ui: { type: 'chart', spec: {...} } }
                        if (eff.ui && eff.ui.type === 'chart' && eff.ui.spec) return eff.ui.spec;
                        // Shape 3: already the documented shape — { type: 'bar'|'line', data: [{x,y}] }
                        if ((eff.type === 'bar' || eff.type === 'line') && Array.isArray(eff.data) && eff.data.length > 0 &&
                            eff.data[0] && typeof eff.data[0] === 'object' && 'x' in eff.data[0] && 'y' in eff.data[0]) {
                          return eff;
                        }
                        return null;
                      };

                      const chartSpec = tryGetChartSpec(result);

                      if (chartSpec) {
                        console.log('🧪 useAGUI: recognized chart spec, adding UI block:', chartSpec);

                        // Use backend's TOOL_CALL_RESULT content (required by Gemini for conversation history)
                        const backendContent = backendToolResultsRef.current[eventData.toolCallId];
                        delete backendToolResultsRef.current[eventData.toolCallId];

                        // Fallback to chart summary if backend result not available
                        const toolContent = backendContent || (() => {
                          const title = chartSpec.title ? `Chart: ${chartSpec.title}` : 'Chart rendered';
                          const dataCount = chartSpec.data?.length || 0;
                          return `${title} (${dataCount} data points, type: ${chartSpec.type || 'bar'})`;
                        })();
                        
                        console.log(`📊 Creating tool message with content: "${toolContent?.substring(0, 100)}..."`);
                        
                        // Add tool message with chart UI block
                        const toolMsg = {
                          role: 'tool' as const,
                          content: toolContent,  // Backend result content for LLM
                          message_id: uuidv4(),
                          toolName: toolData.name,
                          uiBlock: { type: 'chart', spec: chartSpec },  // UI block for visual rendering
                          tool: {
                            toolCallId: eventData.toolCallId
                          }
                        };
                        
                        console.log('📊 Tool message created:', { 
                          role: toolMsg.role, 
                          content: toolMsg.content?.substring(0, 80),
                          toolCallId: toolMsg.tool.toolCallId,
                          hasUiBlock: !!toolMsg.uiBlock,
                          usedBackendContent: !!backendContent
                        });
                        
                        setMessages(prev => [...prev, toolMsg as any]);
                      } else {
                        // Plain tool message — the widget renders it as a tool card,
                        // so content must be a clean string (prefer the backend's result text).
                        const backendContent = backendToolResultsRef.current[eventData.toolCallId];
                        delete backendToolResultsRef.current[eventData.toolCallId];
                        const summary = (result && typeof result === 'object')
                          ? (result.message || JSON.stringify(result))
                          : String(result ?? '');
                        setMessages(prev => [...prev, {
                          role: 'tool',
                          content: backendContent || summary,
                          message_id: uuidv4(),
                          toolName: toolData.name,
                          tool: {
                            toolCallId: eventData.toolCallId
                          }
                        }]);
                      }
                      
                    } catch (error) {
                      console.error(`Host action ${toolData.name} failed:`, error);
                      const errorText = error instanceof Error ? error.message : String(error);
                      // Tell the backend now, so the waiting tool fails fast with the real
                      // error instead of timing out.
                      try {
                        await fetch(`${apiUrl}/host-action-result`, {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(apiToken ? { 'Authorization': `Bearer ${apiToken}` } : {}),
                            ...(tenantId ? { 'X-Tenant-ID': tenantId } : {})
                          },
                          body: JSON.stringify({
                            toolCallId: eventData.toolCallId,
                            toolName: toolData.name,
                            result: null,
                            success: false,
                            error: errorText
                          })
                        });
                      } catch (postError) {
                        console.error('Failed to report host action error to backend:', postError);
                      }
                      // Add error message for UI display
                      setMessages(prev => [...prev, {
                        role: 'tool',
                        content: `Failed: ${error instanceof Error ? error.message : String(error)}`,
                        message_id: uuidv4(),
                        toolName: toolData.name,
                        tool: {
                          toolCallId: eventData.toolCallId
                        }
                      }]);
                    }
                  }
                  
                  // Don't clean up yet - TOOL_CALL_RESULT comes after this and needs the data
                }
              }
              
              // A2UI surfaces streamed by backend tools (bsquare_host.a2ui.render_surface)
              if (eventData.type === 'CUSTOM' && eventData.name === A2UI_EVENT_NAME) {
                setMessages(prev => applyA2UIMessages(prev, eventData.value));
              }

              if (eventData.type === 'TEXT_MESSAGE_START') {
                currentMessageId = eventData.messageId || uuidv4();
                assistantMessage = '';
              }
              
              if (eventData.type === 'RUN_FINISHED') {
                runEnded = true;
                setIsLoading(false);
              }
              
              if (eventData.type === 'RUN_ERROR') {
                reportFailure(eventData.message);
              }
            } catch (e) {
              // Skip invalid JSON lines
            }
          }
        }
      }
      // Stream closed without RUN_FINISHED / RUN_ERROR (proxy timeout, crash).
      if (!runEnded) reportFailure('stream ended without RUN_FINISHED');
    } catch (error) {
      reportFailure(error);
    }
  }, [apiUrl, apiToken, tenantId, messages]);

  // A surface button fired an event action.
  // - Matches a host action (and uiActions is 'direct'): run it on the page now and record the
  //   click + result; the agent sees them with the user's next turn instead of a round-trip.
  // - Otherwise (or if the host action throws): hand it to the agent as a user turn.
  const sendA2UIAction = useCallback(async (action: A2UIAction, label?: string) => {
    const surfaceMsg = messages.find(m => isA2UIMessage(m) && (m.uiBlock as any).surface.surfaceId === action.surfaceId);
    const surface = surfaceMsg ? (surfaceMsg.uiBlock as any).surface as SurfaceState : undefined;
    const dataModel = surface?.sendDataModel ? surface.dataModel : undefined;
    const display = label || action.name;

    if (uiActions === 'direct' && onExecuteHostAction && hostActions?.some(a => a.name === action.name)) {
      try {
        const result = await onExecuteHostAction(action.name, action.context, { source: 'user' });
        const summary = result && typeof result === 'object' ? (result.message || JSON.stringify(result)) : String(result ?? 'done');
        setMessages(prev => [
          ...prev,
          { role: 'user', content: formatActionMessage(action, dataModel, { result: result ?? null }), message_id: uuidv4(), display },
          { role: 'tool', content: summary, message_id: uuidv4(), toolName: action.name, localOnly: true },
        ]);
        return;
      } catch (error) {
        console.warn(`[a2ui] host action ${action.name} failed, asking the agent instead:`, error);
      }
    }
    return sendMessage(formatActionMessage(action, dataModel), { display });
  }, [sendMessage, messages, uiActions, hostActions, onExecuteHostAction]);

  // Two-way binding: input components write to their surface's data model locally.
  const updateSurfaceData = useCallback((surfaceId: string, path: string, value: any) => {
    setMessages(prev => prev.map(m => {
      if (!isA2UIMessage(m) || (m.uiBlock as any).surface.surfaceId !== surfaceId) return m;
      const surface = (m.uiBlock as any).surface as SurfaceState;
      return { ...m, uiBlock: { type: 'a2ui', surface: { ...surface, dataModel: setAtPointer(surface.dataModel, path, value) } } };
    }));
  }, []);

  const clearSession = useCallback(() => {
    sessionManager.clearSession();
    setMessages([]);
    console.log('🗑️ Session cleared');
  }, []);

  const startNewSession = useCallback(() => {
    sessionManager.startNewSession();
    setMessages([]);
    console.log('🆕 Started new session');
  }, []);

  const getSessionInfo = useCallback(() => {
    return sessionManager.getSessionMetadata();
  }, []);

  return {
    messages,
    sendMessage,
    sendA2UIAction,
    updateSurfaceData,
    isLoading,
    clearSession,
    startNewSession,
    getSessionInfo,
    sessionId: sessionManager.getSessionId(),
    threadId: sessionManager.getThreadId()
  };
};
