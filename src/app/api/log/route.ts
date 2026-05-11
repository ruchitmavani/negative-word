import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  try {
    const body = await request.text();
    
    // Log to Vercel's console
    console.log(`[Log API Entry] ${new Date().toISOString()}:`, body);

    return NextResponse.json({ success: true, message: 'Data logged successfully' });
  } catch (error) {
    console.error('Error logging data:', error);
    return NextResponse.json({ success: false, error: 'Failed to log data' }, { status: 500 });
  }
}
