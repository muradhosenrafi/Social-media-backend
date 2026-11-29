const API_URL = "https://bulksmsbd.net/api/smsapi";

export async function sendPhoneOtpSms({ phone, otp }) {
  const apiKey = process.env.BULKSMSBD_API_KEY;
  const senderId = process.env.BULKSMSBD_SENDER_ID;
  if (!apiKey || !senderId) {
    const error = new Error("Phone OTP SMS is not configured on the server.");
    error.code = "SMS_NOT_CONFIGURED";
    throw error;
  }

  const body = new URLSearchParams({
    api_key: apiKey,
    type: "text",
    number: phone,
    senderid: senderId,
    message: `DateNexa যাচাইকরণ কোড: ${otp}। ৫ মিনিটের মধ্যে দিন।`,
  });
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  const text = await response.text();
  let result;
  try { result = JSON.parse(text); } catch { result = null; }
  const accepted = response.ok && (String(result?.response_code) === "202" || text.trim() === "202");
  if (!accepted) {
    const error = new Error("The SMS gateway did not accept the OTP message.");
    error.code = "SMS_SEND_FAILED";
    throw error;
  }
}
