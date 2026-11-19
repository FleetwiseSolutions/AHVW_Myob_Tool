export const MYOB_FORM_TEMPLATE = "AHVW - Service";

export async function fetchInvoicePdf(params: {
  apiBaseUrl: string;
  companyFileId: string;
  uid: string;
  accessToken: string;
  clientId: string;
}): Promise<Buffer> {
  const { apiBaseUrl, companyFileId, uid, accessToken, clientId } = params;

  const url =
    `${apiBaseUrl}/${companyFileId}/Sale/Invoice/Item/${uid}/` +
    `?format=pdf&templatename=${encodeURIComponent(MYOB_FORM_TEMPLATE)}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "x-myobapi-key": clientId,
      "x-myobapi-version": "v2",
      Accept: "application/pdf",
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch invoice PDF. Status: ${res.status}`);
  }

  return Buffer.from(await res.arrayBuffer());
}

export async function sendInvoicePdfEmail(params: {
  to: string;
  subject: string;
  text: string;
  filename: string;
  pdf: Buffer;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!apiKey || !from) {
    throw new Error("RESEND_API_KEY and EMAIL_FROM must be set.");
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [params.to],
      subject: params.subject,
      text: params.text,
      attachments: [
        {
          filename: params.filename,
          content: params.pdf.toString("base64"),
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(
      `Failed to send email. Status: ${res.status} ${await res.text()}`
    );
  }
}