import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  try {
    // Chatwork sends the signature in headers
    const signature = request.headers.get('x-chatworkwebhooksignature') || 'No signature';
    
    // Read the text body
    const body = await request.text();

    // Log to Vercel's console (viewable in Vercel Dashboard -> Logs)
    console.log(`[Chatwork Webhook] Signature: ${signature}`);
    console.log(`[Chatwork Webhook] Payload: ${body}`);

    return NextResponse.json({ success: true, message: 'Chatwork webhook data logged successfully' });
  } catch (error) {
    console.error('Error logging Chatwork webhook data:', error);
    return NextResponse.json({ success: false, error: 'Failed to log data' }, { status: 500 });
  }
}