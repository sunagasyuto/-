import { GoogleGenAI, Type } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY が未設定です。AI Studio の Settings > Secrets パネルで GEMINI_API_KEY を確認してください。'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeminiExtractedLine {
  projectName: string;
  orderNo: string;
  workCategory: string;
  description: string;
  claimedAmountExTax: number;
  assessedAmountExTax: number | null;
  taxRate: number;
  progressAmount: number;
  previousPaidAmount: number;
  remainingAmountExTax: number;
  serialNo: string;
  handwrittenNotes: string;
}

export interface GeminiExtractedInvoice {
  detectedRotationDegrees: number;
  pageCountEstimate: number;
  formatType: 'STANDARD' | 'CUSTOM';
  recipientName: string;
  suggestedBranch: 'SAITAMA' | 'NIIGATA';
  vendorName: string;
  vendorAddress: string;
  vendorPhone: string;
  invoiceRegNo: string;
  invoiceDate: string;
  closingType: '5TH' | '20TH' | 'OTHER';
  paymentMethod: 'BANK_TRANSFER' | 'DIRECT_DEBIT' | 'EXCLUDED';
  paymentMethodNote: string;
  subtotalExTax: number;
  handwrittenSubtotalExTax: number | null;
  tax8: number;
  tax10: number;
  totalIncTax: number;
  handwrittenTotalIncTax: number | null;
  approvalStampsDetected: string[];
  extractionWarnings: string[];
  items: GeminiExtractedLine[];
}

const EXTRACTION_SYSTEM_INSTRUCTION = `あなたは日本の建設会社（埼玉丸山建設／埼玉丸山工務所 および 新潟丸山建設／丸山工務所）の経理支援AIです。
アップロードされた請求書PDF（スキャン画像で90度・180度・270度回転している場合も含む）を正確に読み取り、指定のJSONスキーマで構造化抽出してください。

重要な読み取りルール：
1. ページ回転：PDFが横向き（左90度回転など）でスキャンされている場合、正位置（文字が読める向き）にするために時計回りに何度回転すべきか（0, 90, 180, 270）を detectedRotationDegrees に返してください。
2. 宛先と拠点判定（最重要）：
   - 請求書のあて名（「御中」「殿」の前）を正確に読み取り recipientName に格納してください（例：「㈱埼玉丸山工務所」「㈱丸山工務所」）。
   - 宛名が「㈱埼玉丸山工務所」「株式会社埼玉丸山工務所」「埼玉丸山建設」等（埼玉を含む）なら suggestedBranch = "SAITAMA"
   - 宛名が「㈱丸山工務所」「株式会社丸山工務所」「新潟丸山建設」等（「埼玉」が付かない丸山工務所）なら suggestedBranch = "NIIGATA"
3. 様式判定：
   - 「請求内訳（総括表）」「請求内訳」「埼玉丸山工務所様式」等の指定書式なら formatType = "STANDARD"
   - それ以外の協力会社独自書式なら formatType = "CUSTOM"
4. 手書き修正・※欄・メモの認識：
   - 印刷金額の近くに手書きの数字や「※決定額」「※」欄への記入がある場合は、handwrittenSubtotalExTax / handwrittenTotalIncTax / assessedAmountExTax / handwrittenNotes に正確に抽出してください。
   - 「口座引落」「11/13 口座引落」等の記載があれば paymentMethod = "DIRECT_DEBIT" とし、paymentMethodNote に記載してください。
   - 「注文時の請求書の条件」で「1 締日5日」「② 締日20日」等に丸印があれば closingType を判定してください。
5. 総括表と工事現場別内訳ページの統合：
   - 1ページ目が総括表、2ページ目以降が現場別「請求内訳」の場合、各工事現場の「工事名」「注文番号（工事番号）」「工種名」「前回までの入金額」「今回請求高（税抜）」「残高（税抜）」「※請求書月日通し番号」を items 配列に工事現場単位（または工種明細単位）で格納してください。
   - 金額は必ずカンマ抜きの整数（円）にしてください。推測や補完はせず、読み取れない・不鮮明な項目は extractionWarnings に日本語で明記してください。`;

export async function extractInvoiceFromPdf(
  pdfBuffer: Buffer,
  fileName: string
): Promise<GeminiExtractedInvoice> {
  const ai = getAiClient();

  const pdfPart = {
    inlineData: {
      mimeType: 'application/pdf',
      data: pdfBuffer.toString('base64'),
    },
  };

  const promptPart = {
    text: `ファイル名「${fileName}」の請求書PDFを全ページ精読し、請求書ヘッダ（あて名 recipientName を含む）・手書き修正・印影・工事現場別明細をJSONで抽出してください。日付は可能な限り YYYY-MM-DD 形式（不明時は記載そのまま）、金額はすべて数値（円）にしてください。`,
  };

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: [pdfPart, promptPart] },
    config: {
      systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedRotationDegrees: { type: Type.INTEGER },
          pageCountEstimate: { type: Type.INTEGER },
          formatType: { type: Type.STRING, enum: ['STANDARD', 'CUSTOM'] },
          recipientName: { type: Type.STRING },
          suggestedBranch: { type: Type.STRING, enum: ['SAITAMA', 'NIIGATA'] },
          vendorName: { type: Type.STRING },
          vendorAddress: { type: Type.STRING },
          vendorPhone: { type: Type.STRING },
          invoiceRegNo: { type: Type.STRING },
          invoiceDate: { type: Type.STRING },
          closingType: { type: Type.STRING, enum: ['5TH', '20TH', 'OTHER'] },
          paymentMethod: {
            type: Type.STRING,
            enum: ['BANK_TRANSFER', 'DIRECT_DEBIT', 'EXCLUDED'],
          },
          paymentMethodNote: { type: Type.STRING },
          subtotalExTax: { type: Type.INTEGER },
          handwrittenSubtotalExTax: { type: Type.INTEGER, nullable: true },
          tax8: { type: Type.INTEGER },
          tax10: { type: Type.INTEGER },
          totalIncTax: { type: Type.INTEGER },
          handwrittenTotalIncTax: { type: Type.INTEGER, nullable: true },
          approvalStampsDetected: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          extractionWarnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                projectName: { type: Type.STRING },
                orderNo: { type: Type.STRING },
                workCategory: { type: Type.STRING },
                description: { type: Type.STRING },
                claimedAmountExTax: { type: Type.INTEGER },
                assessedAmountExTax: { type: Type.INTEGER, nullable: true },
                taxRate: { type: Type.NUMBER },
                progressAmount: { type: Type.INTEGER },
                previousPaidAmount: { type: Type.INTEGER },
                remainingAmountExTax: { type: Type.INTEGER },
                serialNo: { type: Type.STRING },
                handwrittenNotes: { type: Type.STRING },
              },
              required: ['projectName', 'claimedAmountExTax'],
            },
          },
        },
        required: [
          'detectedRotationDegrees',
          'formatType',
          'recipientName',
          'suggestedBranch',
          'vendorName',
          'subtotalExTax',
          'totalIncTax',
          'items',
        ],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Gemini API から空のレスポンスが返されました。');
  }
  return JSON.parse(text) as GeminiExtractedInvoice;
}
