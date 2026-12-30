import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';

/** Sends through any SMTP provider. The web app gives up after 10 seconds, so the time limits are shorter. */
const TIMEOUTS = { connectionTimeout: 4000, greetingTimeout: 4000, socketTimeout: 5000 };

/** Some addresses were refused, but the email did go out to the others. */
export class PartialDeliveryException extends ServiceUnavailableException {
  constructor(rejected: string[]) {
    super(`The email was sent, but not to ${rejected.join(', ')}. Please check the address.`);
  }
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  /** Sends one email to everyone given. Throws, with a message for the user, unless every address was accepted. */
  async send(to: string[], subject: string, text: string): Promise<void> {
    const url = this.config.get<string>('SMTP_URL');
    const from = this.config.get<string>('MAIL_FROM');
    if (!url || !from) throw new ServiceUnavailableException('Email sending is not set up yet.');

    let rejected: string[];
    try {
      const result = await createTransport({ url, ...TIMEOUTS }).sendMail({
        from,
        to: to.map((address) => ({ name: '', address })),
        subject,
        text,
      });
      rejected = result.rejected;
    } catch (error) {
      this.logger.error('Could not send an email', error);
      throw new ServiceUnavailableException('The email could not be sent. Please try again shortly.', { cause: error });
    }
    // If every address is refused, sendMail itself throws, so here at least one was accepted.
    if (rejected.length) throw new PartialDeliveryException(rejected);
  }
}
