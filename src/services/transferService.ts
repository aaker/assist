import fetch from 'node-fetch';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { TransferRequest } from '../types/index.js';

const config = getConfig();

const authHeaders = {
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

export async function executeTransfer(transferRequest: TransferRequest): Promise<void> {
  const { callId, transferTo, reason } = transferRequest;
  
  logger.info('Executing call transfer:', { callId, transferTo, reason });
  
  try {
    // First, notify OpenAI about the refer
    await referCall(callId, transferTo, reason);
    
    logger.info('Call transfer executed successfully:', { callId, transferTo });
  } catch (error) {
    logger.error('Failed to execute call transfer:', { 
      callId, 
      transferTo, 
      error: error instanceof Error ? error.message : String(error) 
    });
    throw error;
  }
}

async function referCall(callId: string, transferTo: string, reason?: string): Promise<void> {
  const url = `https://api.openai.com/v1/realtime/calls/${callId}/refer`;
  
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
  
  logger.info('Sending refer request to OpenAI:', { callId, url, payload });
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payload)
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }
    
    const responseText = await response.text();
    const responseData = responseText ? JSON.parse(responseText) : null;
    logger.info('Call referred successfully:', { callId, response: responseData });
  } catch (error) {
    logger.error('Failed to refer call:', { 
      callId, 
      error: error instanceof Error ? error.message : String(error) 
    });
    throw error;
  }
}