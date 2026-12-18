import { GoogleGenAI } from '@google/genai';
import { pool } from '../config/db.js';

// Substitute current Gemini 4/3.5 models for legacy gemini-2.5-flash per @google/genai guidance.
const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const PRIMARY_TIMEOUT_MS = 5000;
const SECONDARY_TIMEOUT_MS = 8000;
const VALID_SENTIMENTS = new Set(['CALM', 'FRUSTRATED', 'ESCALATION_NEEDED']);

const CALL_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    transcript: {
      type: 'string',
      description:
        'A realistic 6-line Indian fintech brokerage customer-care conversation with speaker labels.',
    },
    summary: {
      type: 'string',
      description:
        'Concise 2-sentence summary covering the customer issue and how it was resolved or next steps.',
    },
    sentiment: {
      type: 'string',
      enum: ['CALM', 'FRUSTRATED', 'ESCALATION_NEEDED'],
      description: 'Caller sentiment classification.',
    },
    action_items: {
      type: 'array',
      items: { type: 'string' },
      description: '1 to 3 concise follow-up tasks.',
    },
  },
  required: ['transcript', 'summary', 'sentiment', 'action_items'],
};

const SKILL_CONTEXT = {
  FNO: {
    topic: 'F&O peak margin shortfall alert and NRML position square-off window',
    hindiCustomerLine:
      'Mera Nifty options position par sudden margin shortfall dikha raha hai jabki funds already add kiye the.',
    hindiAgentLine:
      'Maine aapka F&O ledger check kiya hai, pledge collateral update sync ho raha hai aur aapki position safe hai.',
    englishCustomerLine:
      'I just received a peak margin shortfall alert on my Nifty options position even though I transferred funds 10 minutes ago.',
    englishAgentLine:
      'I verified your F&O margin ledger—your pledged collateral sync cleared and no square-off will be triggered.',
    summary:
      'The caller reported a sudden F&O margin shortfall warning despite transferring funds before market volatility. The agent verified the collateral ledger sync, confirmed the position was protected from auto square-off, and logged a margin refresh check.',
    actionItems: [
      'Verify F&O collateral pledge sync in back-office ledger',
      'Send SMS & email confirmation of updated peak margin buffer',
    ],
  },
  KYC: {
    topic: 'CKYC / PAN Aadhaar seeding and segment activation verification',
    hindiCustomerLine:
      'Mera F&O segment activation pichle 2 din se KYC pending dikha raha hai, jabki income proof upload ho chuka hai.',
    hindiAgentLine:
      'Aapka bank statement aur PAN-Aadhaar verification match ho gaya hai, main segment activation priority queue mein mark kar raha hoon.',
    englishCustomerLine:
      'My F&O segment activation has been stuck in KYC review for two days even after uploading my bank statement.',
    englishAgentLine:
      'Your PAN-Aadhaar seeding and income proof passed verification, and I have prioritized your segment activation.',
    summary:
      'The caller followed up on a delayed KYC review holding up derivatives segment activation after document upload. The agent validated the PAN-Aadhaar and income proof records and queued priority activation.',
    actionItems: [
      'Approve CKYC income proof document in onboarding queue',
      'Trigger segment activation status notification to caller',
    ],
  },
  ORDERS: {
    topic: 'Bracket / limit order execution latency and partial fill query',
    hindiCustomerLine:
      'Mera BankNifty limit order orderbook mein pending dikh raha hai jabki price trigger cross ho chuka hai.',
    hindiAgentLine:
      'Exchange feed par partial fill hua hai; main aapke order ID ka execution log verify karke remaining quantity status confirm karta hoon.',
    englishCustomerLine:
      'My BankNifty limit order is still showing pending in the orderbook even though the market touched my trigger price.',
    englishAgentLine:
      'I checked the exchange order log—the order received a partial fill and the remaining lots are active at the top of the book.',
    summary:
      'The caller questioned why a limit order appeared pending after the market touched the trigger price. The agent inspected the exchange execution log, confirmed a partial fill, and clarified the active remaining quantity.',
    actionItems: [
      'Attach exchange execution timestamp log to support ticket',
      'Monitor remaining limit order fill status until market close',
    ],
  },
  PAYMENTS: {
    topic: 'UPI / IMPS instant payout settlement delay and bank reversal check',
    hindiCustomerLine:
      'Maine subah withdrawal request daali thi par abhi tak bank account mein payout credit nahi hua hai.',
    hindiAgentLine:
      'Aapka IMPS payout UTR generate ho chuka hai; settlement gateway par bank acknowledgement 30 minutes mein reflect ho jayega.',
    englishCustomerLine:
      'I initiated an instant withdrawal this morning, but the payout has not reflected in my linked bank account yet.',
    englishAgentLine:
      'Your IMPS payout batch and UTR are confirmed; the bank gateway acknowledgement will reflect shortly without needing a retry.',
    summary:
      'The caller inquired about an IMPS withdrawal request that had not yet appeared in their linked bank account. The agent confirmed the payout UTR generation and advised on the bank gateway settlement window.',
    actionItems: [
      'Share IMPS UTR reference number with caller over WhatsApp/email',
      'Recheck bank settlement webhook status after 30 minutes',
    ],
  },
};

function getSkillTemplate(skill) {
  return (
    SKILL_CONTEXT[String(skill || '').toUpperCase()] || {
      topic: 'brokerage account and trade support query',
      hindiCustomerLine:
        'Mujhe apne trading account ke recent transaction status par turant clarification chahiye.',
      hindiAgentLine:
        'Main aapka account ledger check kar raha hoon aur abhi exact status confirm kar deta hoon.',
      englishCustomerLine:
        'I need an urgent clarification regarding a recent transaction status on my brokerage account.',
      englishAgentLine:
        'I am reviewing your account ledger right now and will confirm the exact status for you.',
      summary:
        'The caller reached out for clarification on a recent brokerage account transaction. The agent reviewed the account ledger, resolved the immediate query, and logged follow-up tracking.',
      actionItems: [
        'Log resolution summary in CRM ticket',
        'Send follow-up confirmation to registered email',
      ],
    }
  );
}

function inferSentimentFromText(text, callerTier, skill) {
  const lower = String(text || '').toLowerCase();
  if (
    lower.includes('escalat') ||
    lower.includes('sebi') ||
    lower.includes('complaint') ||
    lower.includes('legal') ||
    lower.includes('loss')
  ) {
    return 'ESCALATION_NEEDED';
  }
  if (
    lower.includes('angry') ||
    lower.includes('delay') ||
    lower.includes('stuck') ||
    lower.includes('shortfall') ||
    lower.includes('frustrat') ||
    lower.includes('urgent')
  ) {
    return 'FRUSTRATED';
  }
  if (callerTier === 'VIP' && (skill === 'FNO' || skill === 'PAYMENTS')) {
    return 'FRUSTRATED';
  }
  return 'CALM';
}

function buildFallbackTranscript(callRecord, agentName) {
  const callerName = callRecord.caller_name || 'Customer';
  const skill = String(callRecord.required_skill || 'SUPPORT').toUpperCase();
  const language = String(callRecord.language || 'ENGLISH').toUpperCase();
  const tierLabel = callRecord.caller_tier === 'VIP' ? 'VIP priority ' : '';
  const template = getSkillTemplate(skill);

  if (language === 'HINDI') {
    return [
      `Agent (${agentName}): Namaste ${callerName} ji, SmartCall Brokerage ${tierLabel}${skill} desk mein aapka swagat hai. Batayein main kaise madad kar sakta hoon?`,
      `Caller (${callerName}): Namaste, ${template.hindiCustomerLine}`,
      `Agent (${agentName}): Main aapki chinta samajh sakta hoon. Kripya apna client ID confirm karein taaki main live system check kar sakoon.`,
      `Caller (${callerName}): Ji mera client ID verified hai, bas jaldi confirm kar dijiye kyunki market open hai.`,
      `Agent (${agentName}): Bilkul, ${template.hindiAgentLine}`,
      `Caller (${callerName}): Theek hai, clear update ke liye dhanyavaad.`,
    ].join('\n');
  }

  return [
    `Agent (${agentName}): Hello ${callerName}, welcome to SmartCall Brokerage ${tierLabel}${skill} support. How may I assist you today?`,
    `Caller (${callerName}): Hi ${agentName}, ${template.englishCustomerLine}`,
    `Agent (${agentName}): I completely understand the urgency. Let me pull up your live account record and verify the status right away.`,
    `Caller (${callerName}): Thanks, please check quickly as I want to avoid any disruption during market hours.`,
    `Agent (${agentName}): Sure—${template.englishAgentLine}`,
    `Caller (${callerName}): Got it, thank you for the quick resolution and clear update.`,
  ].join('\n');
}

function buildDeterministicFallbackAnalysis(
  callRecord,
  agentRecord,
  customTranscript = null
) {
  const agentName = agentRecord?.name || 'Support Specialist';
  const skill = String(callRecord?.required_skill || 'SUPPORT').toUpperCase();
  const tier = callRecord?.caller_tier || 'REGULAR';
  const template = getSkillTemplate(skill);

  const hasCustom =
    typeof customTranscript === 'string' && customTranscript.trim().length > 0;
  const transcript = hasCustom
    ? customTranscript.trim()
    : buildFallbackTranscript(callRecord, agentName);

  const sentiment = inferSentimentFromText(transcript, tier, skill);
  const actionItems = [...template.actionItems];
  if (tier === 'VIP' && actionItems.length < 3) {
    actionItems.push('Notify VIP relationship manager for courtesy check-in');
  }

  return {
    transcript,
    summary: template.summary,
    sentiment,
    action_items: actionItems.slice(0, 3),
    source: 'fallback',
  };
}

function stripJsonCodeFences(rawText) {
  const trimmed = String(rawText || '').trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function normalizeGeminiPayload(rawOutput, callRecord, agentRecord, customTranscript) {
  const cleaned = stripJsonCodeFences(rawOutput);
  const parsed = JSON.parse(cleaned);

  const hasCustom =
    typeof customTranscript === 'string' && customTranscript.trim().length > 0;

  const transcript = hasCustom
    ? customTranscript.trim()
    : typeof parsed?.transcript === 'string' && parsed.transcript.trim().length > 0
      ? parsed.transcript.trim()
      : null;

  const summary =
    typeof parsed?.summary === 'string' && parsed.summary.trim().length > 0
      ? parsed.summary.trim()
      : null;

  const rawSentiment = String(parsed?.sentiment || '').trim().toUpperCase();
  const sentiment = VALID_SENTIMENTS.has(rawSentiment) ? rawSentiment : 'CALM';

  const actionItems = Array.isArray(parsed?.action_items)
    ? parsed.action_items
        .filter((item) => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, 3)
    : [];

  if (!transcript || !summary || actionItems.length === 0) {
    throw new Error('Gemini JSON output missing required fields.');
  }

  return {
    transcript,
    summary,
    sentiment,
    action_items: actionItems,
    source: 'gemini',
  };
}

function buildGeminiPrompt(callRecord, agentRecord, customTranscript) {
  const callerName = callRecord.caller_name || 'Customer';
  const callerTier = callRecord.caller_tier || 'REGULAR';
  const requiredSkill = callRecord.required_skill || 'GENERAL';
  const language = callRecord.language || 'ENGLISH';
  const agentName = agentRecord?.name || 'Support Specialist';
  const template = getSkillTemplate(requiredSkill);

  const baseMetadata = [
    `Call ID: ${callRecord.id}`,
    `Caller Name: ${callerName}`,
    `Caller Tier: ${callerTier}`,
    `Required Skill: ${requiredSkill} (${template.topic})`,
    `Language: ${language}`,
    `Assigned Agent: ${agentName}`,
  ].join('\n');

  if (typeof customTranscript === 'string' && customTranscript.trim().length > 0) {
    return `You are a post-call QA analyst for an Indian retail fintech & stock brokerage contact center.

Analyze the following completed call and its transcript.

${baseMetadata}

Provided Transcript:
"""
${customTranscript.trim()}
"""

Return strict JSON matching the schema:
- "transcript": return the exact provided transcript unchanged.
- "summary": concise 2-sentence summary of the customer's issue and the resolution/next step.
- "sentiment": exactly one of "CALM", "FRUSTRATED", or "ESCALATION_NEEDED".
- "action_items": array of 1 to 3 short, concrete follow-up tasks.`;
  }

  const languageGuidance =
    String(language).toUpperCase() === 'HINDI'
      ? 'Write the 6-line dialogue in natural Indian Hinglish (conversational Hindi in Roman script with standard fintech terms like margin, order, KYC, UTR).'
      : 'Write the 6-line dialogue in crisp Indian English fintech customer-support style.';

  return `You are an AI post-call intelligence engine for an Indian retail fintech & brokerage contact center.

Generate a realistic 6-line customer-care conversation for this completed call and analyze it in one strict JSON response.

${baseMetadata}

Requirements:
- ${languageGuidance}
- Format "transcript" as exactly 6 alternating lines starting with "Agent (${agentName}):" and "Caller (${callerName}):".
- Make the scenario specific to "${requiredSkill}" (${template.topic}) and reflect "${callerTier}" urgency.
- "summary": concise 2-sentence summary of the issue and resolution.
- "sentiment": classify realistically as "CALM", "FRUSTRATED", or "ESCALATION_NEEDED".
- "action_items": array of 1 to 3 short, actionable follow-up tasks.`;
}

function isUsableApiKey(apiKey) {
  if (typeof apiKey !== 'string') return false;
  const trimmed = apiKey.trim();
  return (
    trimmed.length > 0 &&
    trimmed !== 'your_gemini_api_key_here' &&
    !trimmed.startsWith('your_')
  );
}

async function invokeGeminiWithTimeout(ai, model, prompt, timeoutMs) {
  const controller = new AbortController();
  let timer = null;

  try {
    const requestPromise = ai.interactions.create(
      {
        model,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: CALL_ANALYSIS_SCHEMA,
        },
      },
      {
        timeout: timeoutMs,
        retries: { strategy: 'none' },
        signal: controller.signal,
      }
    );

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    return await Promise.race([requestPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function analyzeCompletedCall(
  callRecord,
  agentRecord = null,
  customTranscript = null
) {
  if (!callRecord?.id) {
    throw new Error('analyzeCompletedCall requires a valid callRecord with id.');
  }

  const apiKey = process.env.GEMINI_API_KEY;
  let analysis;

  if (!isUsableApiKey(apiKey)) {
    console.warn(
      `[AI_SUMMARY] Warning: GEMINI_API_KEY missing or placeholder for Call #${callRecord.id}. Using deterministic fallback.`
    );
    analysis = buildDeterministicFallbackAnalysis(
      callRecord,
      agentRecord,
      customTranscript
    );
  } else {
    const prompt = buildGeminiPrompt(callRecord, agentRecord, customTranscript);
    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { timeout: SECONDARY_TIMEOUT_MS },
    });

    const attempts = [
      { model: PRIMARY_GEMINI_MODEL, timeoutMs: PRIMARY_TIMEOUT_MS },
      { model: FALLBACK_GEMINI_MODEL, timeoutMs: SECONDARY_TIMEOUT_MS },
    ];

    for (const attempt of attempts) {
      try {
        const interaction = await invokeGeminiWithTimeout(
          ai,
          attempt.model,
          prompt,
          attempt.timeoutMs
        );
        analysis = normalizeGeminiPayload(
          interaction?.output_text,
          callRecord,
          agentRecord,
          customTranscript
        );
        break;
      } catch (err) {
        console.warn(
          `[AI_SUMMARY] Warning: ${attempt.model} failed for Call #${callRecord.id} (${err?.status || ''} ${err?.message || err}).`
        );
      }
    }

    if (!analysis) {
      console.warn(
        `[AI_SUMMARY] Warning: All Gemini models unavailable for Call #${callRecord.id}. Using deterministic fallback.`
      );
      analysis = buildDeterministicFallbackAnalysis(
        callRecord,
        agentRecord,
        customTranscript
      );
    }
  }

  const { rows } = await pool.query(
    `
    UPDATE calls
    SET transcript = $1,
        ai_summary = $2,
        sentiment = $3,
        action_items = $4::jsonb
    WHERE id = $5
    RETURNING id, caller_name, caller_tier, required_skill, language,
              assigned_agent_id, transcript, ai_summary, sentiment, action_items, ended_at
    `,
    [
      analysis.transcript,
      analysis.summary,
      analysis.sentiment,
      JSON.stringify(analysis.action_items),
      callRecord.id,
    ]
  );

  const savedCall = rows[0] || callRecord;
  const analyzedAt = new Date().toISOString();

  return {
    call_id: savedCall.id,
    caller_name: savedCall.caller_name,
    caller_tier: savedCall.caller_tier,
    required_skill: savedCall.required_skill,
    agent_name: agentRecord?.name || null,
    transcript: savedCall.transcript ?? analysis.transcript,
    ai_summary: savedCall.ai_summary ?? analysis.summary,
    sentiment: savedCall.sentiment ?? analysis.sentiment,
    action_items: Array.isArray(savedCall.action_items)
      ? savedCall.action_items
      : analysis.action_items,
    analyzed_at: analyzedAt,
    source: analysis.source,
  };
}
