import fetch from 'node-fetch';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { TransferRequest } from '../types/index.js';

const config = getConfig();

// Store client secrets for active calls to use for transfers
const callClientSecrets = new Map<string, string>();

const defaultAuthHeaders = {
  Authorization: `Bearer ${config.openaiApiKey}`,
  'Content-Type': 'application/json'
};

export function detectTransferIntent(text: string): { isTransfer: boolean; transferTo?: string } {
  const transferKeywords = [
    'transfer', 'connect me to', 'speak to', 'talk to', 'put me through',
    'forward me to', 'direct me to', 'route me to', 'switch me to'
  ];
  
  const textLower = text.toLowerCase();
  
  const hasTransferKeyword = transferKeywords.some(keyword => 
    textLower.includes(keyword.toLowerCase())
  );
  
  if (!hasTransferKeyword) {
    return { isTransfer: false };
  }
  
  // Extract potential transfer targets
  const departmentPatterns = [
    /(?:transfer|connect|speak|talk|put|forward|direct|route|switch).*?(?:me\s+)?to\s+([a-zA-Z\s]+?)(?:\s|$|,|\.)/i,
    /(?:can\s+i\s+speak\s+to|i\s+need\s+to\s+talk\s+to|connect\s+me\s+with)\s+([a-zA-Z\s]+?)(?:\s|$|,|\.)/i
  ];
  
  for (const pattern of departmentPatterns) {
    const match = textLower.match(pattern);
    if (match && match[1]) {
      const transferTo = match[1].trim();
      // Common departments/extensions
      const validTargets = [
        'sales', 'support', 'billing', 'technical support', 'manager', 'supervisor',
        'accounting', 'customer service', 'reception', 'admin', 'hr', 'human resources'
      ];
      
      if (validTargets.some(target => transferTo.includes(target))) {
        return { isTransfer: true, transferTo };
      }
    }
  }
  
  return { isTransfer: true, transferTo: 'operator' };
}

// Function to store client secret for a call
export function storeClientSecretForCall(callId: string, clientSecret: string): void {
  logger.info('STORING CLIENT SECRET FOR CALL:', {
    callId,
    clientSecretLength: clientSecret.length,
    storedSecretsCount: callClientSecrets.size + 1
  });
  callClientSecrets.set(callId, clientSecret);
}

// Function to remove client secret when call ends
export function removeClientSecretForCall(callId: string): void {
  const removed = callClientSecrets.delete(callId);
  logger.info('REMOVED CLIENT SECRET FOR CALL:', {
    callId,
    wasStored: removed,
    remainingSecretsCount: callClientSecrets.size
  });
}

export async function executeTransfer(transferRequest: TransferRequest): Promise<void> {
  const { callId, transferTo, reason } = transferRequest;
  
  logger.info('=== EXECUTING CALL TRANSFER ===', {
    callId,
    transferTo,
    reason,
    hasStoredClientSecret: callClientSecrets.has(callId),
    timestamp: new Date().toISOString()
  });
  
  try {
    await referCall(callId, transferTo, reason);
    
    logger.info('=== CALL TRANSFER EXECUTED SUCCESSFULLY ===', {
      callId,
      transferTo,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('=== CALL TRANSFER FAILED ===', {
      callId,
      transferTo,
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}

async function referCall(callId: string, transferTo: string, reason?: string): Promise<void> {
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/refer`;
  
  logger.info('=== CALL REFER START ===', {
    callId,
    transferTo,
    reason,
    url,
    timestamp: new Date().toISOString()
  });
  
  // Determine which authentication to use
  const clientSecret = callClientSecrets.get(callId);
  const authHeaders = clientSecret ? {
    Authorization: `Bearer ${clientSecret}`,
    'Content-Type': 'application/json'
  } : defaultAuthHeaders;
  
  logger.info('AUTHENTICATION METHOD FOR TRANSFER:', {
    callId,
    usingClientSecret: !!clientSecret,
    clientSecretLength: clientSecret?.length,
    authMethod: clientSecret ? 'CLIENT_SECRET' : 'API_KEY',
    authHeader: clientSecret ? 
      `Bearer ${clientSecret.substring(0, 20)}...` : 
      `Bearer ${config.openaiApiKey.substring(0, 10)}...`
  });
  
  // Extract just the number/extension from strings like "user 2000" or "department sales"
  let cleanTarget = transferTo;
  
  // Remove common prefixes and extract the actual target
  if (transferTo.toLowerCase().startsWith('user ')) {
    cleanTarget = transferTo.substring(5); // Remove "user "
  } else if (transferTo.toLowerCase().startsWith('extension ')) {
    cleanTarget = transferTo.substring(10); // Remove "extension "
  } else if (transferTo.toLowerCase().startsWith('department ')) {
    cleanTarget = transferTo.substring(11); // Remove "department "
  }
  
  // Format as SIP URI: sip:number@openai
  const sipUri = `sip:${cleanTarget.trim()}@openai`;
  
  const payload = {
    target_uri: sipUri,
    reason: reason || `Transfer requested to ${transferTo}`
  };
  
  logger.info('REFER REQUEST DETAILS:', {
    callId,
    originalTransferTo: transferTo,
    cleanTarget,
    sipUri,
    payload: JSON.stringify(payload, null, 2),
    headers: {
      Authorization: authHeaders.Authorization.substring(0, 30) + '...',
      'Content-Type': authHeaders['Content-Type']
    }
  });
  
  const requestStartTime = Date.now();
  
  try {
    logger.info('SENDING REFER REQUEST:', {
      callId,
      method: 'POST',
      url,
      bodySize: JSON.stringify(payload).length,
      timestamp: new Date().toISOString()
    });
    
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payload)
    });
    
    const requestDuration = Date.now() - requestStartTime;
    
    logger.info('REFER RESPONSE RECEIVED:', {
      callId,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      requestDuration: `${requestDuration}ms`,
      ok: response.ok,
      authMethodUsed: clientSecret ? 'CLIENT_SECRET' : 'API_KEY'
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      logger.error('REFER REQUEST FAILED:', {
        callId,
        status: response.status,
        statusText: response.statusText,
        errorText,
        requestDuration: `${requestDuration}ms`,
        authMethodUsed: clientSecret ? 'CLIENT_SECRET' : 'API_KEY',
        payload: JSON.stringify(payload, null, 2),
        troubleshooting: [
          clientSecret ? 'Client secret may have expired' : 'API key may be invalid',
          'Call may have ended before transfer',
          'SIP URI format may be incorrect',
          'Target extension may not exist'
        ]
      });
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }
    
    const responseText = await response.text();
    logger.info('RAW REFER RESPONSE:', {
      callId,
      responseText,
      responseLength: responseText.length
    });
    
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('=== CALL REFERRED SUCCESSFULLY ===', {
      callId,
      response: responseData,
      requestDuration: `${requestDuration}ms`,
      authMethodUsed: clientSecret ? 'CLIENT_SECRET' : 'API_KEY'
    });
  } catch (error) {
    const requestDuration = Date.now() - requestStartTime;
    logger.error('=== CALL REFER FAILED ===', {
      callId,
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      requestDuration: `${requestDuration}ms`,
      authMethodUsed: clientSecret ? 'CLIENT_SECRET' : 'API_KEY',
      hasStoredSecret: callClientSecrets.has(callId),
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}