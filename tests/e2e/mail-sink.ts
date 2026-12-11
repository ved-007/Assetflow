import { SMTPServer } from "smtp-server";

export async function startMailSink() {
  const messages: { to: string[]; text: string }[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    size: 200_000,
    onData(stream, session, done) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", done);
      stream.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8").replace(/=\r?\n/g, "").replaceAll("=3D", "=");
        messages.push({ to: session.envelope.rcptTo.map(({ address }) => address), text });
        done();
      });
    },
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(1026, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return {
    link(email: string, subject: string) {
      const message = messages.find(({ to, text }) => to.includes(email) && text.includes(`Subject: ${subject}`));
      return message?.text.match(/https?:\/\/[^\s]+/)?.[0] ?? "";
    },
    close() { return new Promise<void>((resolve) => server.close(resolve)); },
  };
}
