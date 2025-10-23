import fetch from 'node-fetch';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { CallAcceptPayload, ClientSecretRequest, ClientSecretResponse, McpServerConfig } from '../types/index.js';

const config = getConfig();

let authHeaders = {
  Authorization: `Bearer ${config.openaiApiKey}`,
  'Content-Type': 'application/json'
};


const callAcceptPayload: CallAcceptPayload = {
  type: 'realtime',
  instructions: 'You MUST respond only in English. Please do NOT make up information. You are a virtual receptionist for {COMPANY}. You have access to the ns-api MCP tool - USE IT IMMEDIATELY when the call starts to get the directory of users and queues.  The MCP tool uses "~" as a wildcard for the domain. Always use this tool before helping with transfers or directory questions. When transferring get confirmation first then use format: "I\'ll transfer you now. TRANSFER_REQUEST:2000".',
  model: 'gpt-realtime' // 'gpt-realtime'
};

export async function createClientSecret(mcpServers?: McpServerConfig[]): Promise<ClientSecretResponse> {
  const url = 'https://api.openai.com/v1/realtime/client_secrets';
  
  logger.info('=== MCP CLIENT SECRET CREATION START ===', {
    timestamp: new Date().toISOString(),
    mcpServersProvided: !!mcpServers,
    mcpServerCount: mcpServers?.length || 0,
    url
  });
  
  const requestBody: ClientSecretRequest = {
    session: {
      type: 'realtime',
      model: 'gpt-realtime',
      ...(mcpServers && mcpServers.length > 0 && {
        tools: mcpServers.map(server => {
          const { 'x-openapi-base-url': _, ...serverWithoutBaseUrl } = server;
          return {
            type: 'mcp' as const,
            ...serverWithoutBaseUrl
          };
        })
      })
    }
  };
  
  logger.info('CLIENT SECRET REQUEST DETAILS:', {
    url,
    headers: {
      Authorization: `Bearer ${config.openaiApiKey.substring(0, 10)}...`,
      'Content-Type': 'application/json',
      //'x-openapi-base-url': (config as any)['x-openapi-base-url']
    },
    requestBody: JSON.stringify(requestBody, null, 2)
  });

  if (requestBody.session.tools) {
    logger.info('MCP TOOLS CONFIGURATION:', { 
      toolCount: requestBody.session.tools.length,
      tools: requestBody.session.tools.map((tool, index) => ({
        index,
        type: tool.type,
        server_label: tool.server_label,
        server_url: tool.server_url,
        require_approval: tool.require_approval,
        full_tool: JSON.stringify(tool, null, 2)
      }))
    });
    
    // Validate each MCP server configuration
    requestBody.session.tools.forEach((tool, index) => {
      logger.info(`MCP TOOL VALIDATION [${index}]:`, {
        hasServerLabel: !!tool.server_label,
        hasServerUrl: !!tool.server_url,
        serverLabelLength: tool.server_label?.length,
        serverUrlValid: tool.server_url?.startsWith('http'),
        requiresApproval: tool.require_approval
      });
    });
  } else {
    logger.warn('NO MCP TOOLS CONFIGURED - request will not include MCP servers', {
      mcpServersLength: mcpServers?.length,
      mcpServersProvided: !!mcpServers
    });
  }
  
  const requestStartTime = Date.now();
  
  try {
    logger.info('SENDING CLIENT SECRET REQUEST:', {
      method: 'POST',
      url,
      bodySize: JSON.stringify(requestBody).length,
      timestamp: new Date().toISOString()
    });
    
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(requestBody)
    });
    
    const requestDuration = Date.now() - requestStartTime;
    
    logger.info('CLIENT SECRET RESPONSE RECEIVED:', {
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      requestDuration: `${requestDuration}ms`,
      ok: response.ok
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      logger.error('CLIENT SECRET REQUEST FAILED:', {
        status: response.status,
        statusText: response.statusText,
        errorText,
        requestDuration: `${requestDuration}ms`,
        requestBody: JSON.stringify(requestBody, null, 2),
        headers: Object.fromEntries(response.headers.entries())
      });
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }
    
    const responseText = await response.text();
    logger.info('RAW CLIENT SECRET RESPONSE:', {
      responseText,
      responseLength: responseText.length
    });
    
    let responseData: ClientSecretResponse;
    try {
      responseData = JSON.parse(responseText) as ClientSecretResponse;
    } catch (parseError) {
      logger.error('FAILED TO PARSE CLIENT SECRET RESPONSE:', {
        parseError: parseError instanceof Error ? parseError.message : String(parseError),
        responseText
      });
      throw new Error(`Failed to parse response: ${parseError}`);
    }
    
    logger.info('CLIENT SECRET CREATED SUCCESSFULLY:', { 
      expires_at: responseData?.expires_at,
      secretLength: responseData?.value?.length,
      hasSession: !!responseData?.session,
      sessionDetails: responseData?.session ? {
        type: responseData.session.type,
        model: responseData.session.model,
        toolCount: responseData.session.tools?.length || 0
      } : null,
      requestDuration: `${requestDuration}ms`
    });
    
    // Validate the MCP tools are present in the response
    if (mcpServers && mcpServers.length > 0) {
      if (!responseData?.session?.tools || responseData.session.tools.length === 0) {
        logger.warn('MCP TOOLS MISSING FROM RESPONSE:', {
          expectedToolCount: mcpServers.length,
          actualToolCount: responseData?.session?.tools?.length || 0,
          responseSession: responseData?.session
        });
      } else {
        logger.info('MCP TOOLS CONFIRMED IN RESPONSE:', {
          expectedCount: mcpServers.length,
          actualCount: responseData.session.tools.length,
          toolsMatch: responseData.session.tools.length === mcpServers.length
        });
      }
    }
    
    logger.info('=== MCP CLIENT SECRET CREATION SUCCESS ===');
    return responseData;
  } catch (error) {
    const requestDuration = Date.now() - requestStartTime;
    logger.error('=== MCP CLIENT SECRET CREATION FAILED ===', { 
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      requestDuration: `${requestDuration}ms`,
      url,
      mcpServerCount: mcpServers?.length || 0,
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}

export async function acceptCallWithClientSecret(callId: string, clientSecret: string, description?: string): Promise<void> {
  if (callId == "rtc_ee44249484a74aefaae407509fca54cb") {
    logger.warn('Skipping call acceptance for test call ID:', { callId });
    return;
  }
  
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/accept`;

  logger.info('=== CALL ACCEPTANCE WITH CLIENT SECRET START ===', {
    callId,
    url,
    clientSecretLength: clientSecret.length,
    hasDescription: !!description,
    timestamp: new Date().toISOString()
  });

  const clientSecretHeaders = {
    Authorization: `Bearer ${clientSecret}`,
    'Content-Type': 'application/json'
  };

  const modifiedPayload = { ...callAcceptPayload };
  modifiedPayload.instructions = modifiedPayload.instructions.replace('{COMPANY}', description || ' our company');

  logger.info('CALL ACCEPT REQUEST DETAILS:', {
    callId,
    url,
    headers: {
      Authorization: `Bearer ${clientSecret.substring(0, 20)}...`,
      'Content-Type': 'application/json'
    },
    payload: JSON.stringify(modifiedPayload, null, 2)
  });

  const requestStartTime = Date.now();
  
  try {
    logger.info('SENDING CALL ACCEPT REQUEST:', {
      callId,
      method: 'POST',
      url,
      bodySize: JSON.stringify(modifiedPayload).length,
      timestamp: new Date().toISOString()
    });
    
    const response = await fetch(url, {
      method: 'POST',
      headers: clientSecretHeaders,
      body: JSON.stringify(modifiedPayload)
    });

    const requestDuration = Date.now() - requestStartTime;
    
    logger.info('CALL ACCEPT RESPONSE RECEIVED:', {
      callId,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      requestDuration: `${requestDuration}ms`,
      ok: response.ok
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error('CALL ACCEPT REQUEST FAILED:', {
        callId,
        status: response.status,
        statusText: response.statusText,
        errorText,
        requestDuration: `${requestDuration}ms`,
        payload: JSON.stringify(modifiedPayload, null, 2),
        headers: Object.fromEntries(response.headers.entries())
      });
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const responseText = await response.text();
    logger.info('RAW CALL ACCEPT RESPONSE:', {
      callId,
      responseText,
      responseLength: responseText.length
    });
    
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('=== CALL ACCEPTED SUCCESSFULLY WITH CLIENT SECRET ===', {
      callId,
      response: responseData,
      requestDuration: `${requestDuration}ms`
    });
  } catch (error) {
    const requestDuration = Date.now() - requestStartTime;
    logger.error('=== CALL ACCEPT WITH CLIENT SECRET FAILED ===', {
      callId,
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      requestDuration: `${requestDuration}ms`,
      url,
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}

export async function acceptCall(callId: string): Promise<void> {
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/accept`;

  logger.info('Accepting call:', { callId, url, callAcceptPayload });

  try { 
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(callAcceptPayload)
    });

    logger.info('Post Accepting call:', { callId, url });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const responseText = await response.text();
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('Call accepted successfully:', { callId, response: responseData });
  } catch (error) {
    logger.error('Failed to accept call:', { callId, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}