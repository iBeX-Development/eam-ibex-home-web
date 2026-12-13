import { modulePath } from './module-paths.js';
import { t } from './client.js';

const issues = {
  SIGN_IN_REQUIRED: ['AI ашиглахын тулд нэвтэрнэ үү.', 'Sign in to use AI.'],
  AI_ACCESS_REQUIRED: ['AI ашиглахад шинжээчийн эрх шаардлагатай.', 'An analyst role is required to use AI.'],
  AI_SETUP_REQUIRED: ['Тохиргоонд LLM холболтоо идэвхжүүлнэ үү.', 'Set up an LLM connection in Settings.'],
  AI_STORAGE_UNAVAILABLE: ['AI тохиргооны хадгалалт түр боломжгүй байна.', 'AI settings storage is currently unavailable.'],
  AI_SETTINGS_CHANGED: ['AI тохиргоо шинэчлэгдсэн байна. Дахин ачаална уу.', 'AI settings have changed. Reload them to continue.'],
  AI_PROVIDER_REQUIRED: ['Үйлчилгээ үзүүлэгчээ сонгоно уу.', 'Select a provider.'],
  AI_KEY_REQUIRED: ['Сонгосон үйлчилгээнд хүчинтэй API түлхүүр оруулна уу.', 'Enter an API key for the chosen provider.'],
  AI_KEY_REPLACE: ['API түлхүүрээ дахин оруулж, холболтыг шалгана уу.', 'Re-enter your API key and test the connection.'],
  AI_MODEL_REQUIRED: ['Загварын ID-г зөв оруулна уу.', 'Enter a valid model ID.'],
  AI_MODELS_UNAVAILABLE: ['Загварын жагсаалтыг авах боломжгүй байна. ID-г гараар оруулж болно.', 'The model list is unavailable. You can enter a model ID manually.'],
  AI_PROVIDER_AUTH: ['API түлхүүр эсвэл загварт хандах эрхийг үйлчилгээ үзүүлэгчээс шалгана уу.', 'Check the API key and model access with your provider.'],
  AI_PROVIDER_MODEL: ['Үйлчилгээ үзүүлэгч энэ загварын хүсэлтийг хүлээж авсангүй. Загварын ID, эрх болон текст үүсгэх боломжийг шалгана уу.', 'The provider rejected this model request. Check its ID, access and text generation support.'],
  AI_PROVIDER_LIMIT: ['Үйлчилгээ үзүүлэгчийн квот, давтамжийн хязгаар эсвэл төлбөрийн төлөвийг шалгана уу.', 'Check your provider quota, rate limits or billing status.'],
  AI_PROVIDER_TIMEOUT: ['Үйлчилгээ үзүүлэгчийн хариу удааширлаа. Дахин оролдоно уу.', 'The provider timed out. Try again.'],
  AI_PROVIDER_UNAVAILABLE: ['Үйлчилгээ үзүүлэгчтэй холбогдож чадсангүй. Дахин оролдоно уу.', 'The provider could not be reached. Try again.'],
  AI_REQUEST_LIMIT: ['Хүсэлт давхардсан эсвэл түр хязгаар хүрсэн. Түр хүлээгээд дахин оролдоно уу.', 'The request was duplicated or the rate limit was reached. Wait briefly and try again.'],
  AI_MODEL_EMPTY: ['Загвар текст буцаасангүй. Өөр текст үүсгэх загвар сонгон шалгана уу.', 'The model returned no text. Try a different text generation model.'],
  AI_MODEL_OUTPUT_INVALID: ['Загвар эх нотолгоотой нийцэх хариу өгөөгүй. Дахин оролдох эсвэл загвараа сольж болно.', 'The model did not return a verifiable answer. Retry or choose a different model.'],
  AI_EVIDENCE_LIMIT: ['Нэг AI хүсэлтэд 36 суваг, 360 нотолгоо хүртэл хамруулна. Хамруулах батлах шийдвэрийн тоог цөөлнө үү.', 'One AI request supports up to 36 channels and 360 evidence items. Select fewer approvals.'],
  AI_PAYLOAD_LIMIT: ['Хүсэлтийн хэмжээ хэтэрсэн байна. Хамруулах батлах шийдвэрийн тоог цөөлнө үү.', 'The request was too large. Select fewer approvals.'],
  AI_EVIDENCE_INVALID: ['Сонгосон сувгуудын нотолгоог нягтлаад дахин оролдоно уу.', 'Check the evidence for the selected channels and try again.'],
  AI_UNAVAILABLE: ['AI үйлчилгээг одоогоор ашиглах боломжгүй байна.', 'The AI service is currently unavailable.'],
};

export const aiMessage = error => t(...(issues[error?.code] ?? issues.AI_UNAVAILABLE));

export async function aiRequest(action, body = {}, signal) {
  const response = await fetch(modulePath('api/ai/' + action), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
    body: JSON.stringify(body), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error('AI request failed'), { code: data?.code });
  return data;
}
