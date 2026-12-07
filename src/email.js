async function sendResendEmail({ to, subject, html }) {
    if (!process.env.RESEND_API_KEY) {
        throw new Error('RESEND_API_KEY is not configured');
    }

    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: process.env.EMAIL_FROM || 'Macha Gaming <noreply@example.com>',
            to: [to],
            subject,
            html
        })
    });

    if (!response.ok) {
        const details = await response.text();
        throw new Error(`Resend rejected email: ${response.status} ${details}`);
    }
}

module.exports = { sendResendEmail };
