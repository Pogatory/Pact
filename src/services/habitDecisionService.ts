import { Attachment } from 'discord.js';
import { getAiConfig } from '../utils/config';
import { askDecisions, downloadAttachmentImage, getNoulBoolean } from './decisionService';

function getDecisionConfig(): { apiKey: string; model: string; fallbackModel: string } | null {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const aiConfig = getAiConfig();
  return { apiKey, model: aiConfig.decisionModel, fallbackModel: aiConfig.decisionFallbackModel };
}

export interface CustomHabitDecisionResult {
  proofValid: boolean | null;
  decisionUsed: boolean;
  imageError?: boolean;
}

/**
 * Verify an optional proof image for a custom habit completion.
 * On-time status is computed deterministically in customHabitService.
 */
export async function evaluateCustomHabitCompletion({
  habitName,
  description,
  attachment,
}: {
  habitName: string;
  description?: string | null;
  attachment?: Attachment | null;
}): Promise<CustomHabitDecisionResult> {
  if (!attachment) return { proofValid: null, decisionUsed: false };

  const config = getDecisionConfig();
  if (!config) return { proofValid: null, decisionUsed: false };

  const imageDataUrl = await downloadAttachmentImage(attachment);
  if (!imageDataUrl) {
    return { proofValid: null, decisionUsed: false, imageError: true };
  }

  const state = [
    {
      type: 'text',
      text: `Habit: ${habitName}${description ? `\nDescription: ${description}` : ''}\nAn image attachment is provided as proof of completion.`,
    },
    { type: 'image_url', image_url: { url: imageDataUrl } },
  ];

  const answers = await askDecisions({
    apiKey: config.apiKey,
    model: config.model,
    fallbackModel: config.fallbackModel,
    state,
    questions: {
      proof_valid: {
        type: 'noul',
        instructions: `The attached image is valid proof that the user completed the habit "${habitName}".`,
        criteria: {
          true: 'The image shows relevant evidence that the habit was completed.',
          false: 'The image is unrelated, blank, or does not show evidence of completing the habit.',
        },
      },
    },
  });

  if (!answers) return { proofValid: null, decisionUsed: false };
  const proofValid = getNoulBoolean(answers, 'proof_valid');
  return { proofValid, decisionUsed: proofValid !== null };
}
