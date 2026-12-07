import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AuthModule } from '../src/auth/auth.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';
import { EmailService } from '../src/email/email.service.js';
import { WhatsAppService } from '../src/whatsapp/whatsapp.service.js';
import { PasswordResetService } from '../src/auth/services/password-reset.service.js';
import { EmailVerificationService } from '../src/auth/services/email-verification.service.js';
import { AccountActivationService } from '../src/auth/services/account-activation.service.js';
import { PhoneVerificationService } from '../src/auth/phone-verification.service.js';
import { RegistrationModule } from '../src/registration/registration.module.js';
import { RegistrationService } from '../src/registration/registration.service.js';

const secret = 'auth-module-guard-test-secret';

class TestJwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
      issuer: 'edw-api',
      audience: 'edw-client',
    });
  }

  validate(payload: { sub: string }) {
    if (payload.sub !== 'actor-1') return null;
    return {
      id: payload.sub,
      email: 'actor@example.test',
      roles: ['USER'],
      permissions: [],
      mustChangePassword: false,
    };
  }
}

describe('AuthModule JWT guard wiring (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const authService = {
    login: vi.fn().mockResolvedValue({ accessToken: 'access', refreshToken: 'refresh' }),
    refresh: vi.fn().mockResolvedValue({ accessToken: 'next-access', refreshToken: 'next-refresh' }),
    getProfile: vi.fn().mockResolvedValue({ id: 'actor-1', email: 'actor@example.test' }),
    uploadProfilePhoto: vi.fn(),
  };
  const activationService = {
    activate: vi.fn().mockResolvedValue({ message: 'activated' }),
  };
  const passwordResetService = {
    requestEmailReset: vi.fn().mockResolvedValue({ message: 'accepted' }),
    sendWhatsappOtp: vi.fn().mockResolvedValue({ message: 'accepted' }),
    verifyWhatsAppOtp: vi.fn().mockResolvedValue({ message: 'verified' }),
    resetPassword: vi.fn().mockResolvedValue({ message: 'reset' }),
  };
  const registrationService = {
    create: vi.fn().mockResolvedValue({ id: 'registration-1' }),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_ACCESS_SECRET: secret })],
        }),
        AuthModule,
        RegistrationModule,
        JwtModule.register({
          secret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
    })
      .overrideProvider(AuthService)
      .useValue(authService)
      .overrideProvider(AccountActivationService)
      .useValue(activationService)
      .overrideProvider(EmailVerificationService)
      .useValue({})
      .overrideProvider(PasswordResetService)
      .useValue(passwordResetService)
      .overrideProvider(PhoneVerificationService)
      .useValue({})
      .overrideProvider(EmailService)
      .useValue({})
      .overrideProvider(WhatsAppService)
      .useValue({})
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(PermissionService)
      .useValue({ hasAllPermissions: vi.fn().mockResolvedValue(false) })
      .overrideProvider(JwtStrategy)
      .useClass(TestJwtStrategy)
      .overrideProvider(RegistrationService)
      .useValue(registrationService)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    jwt = moduleFixture.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects anonymous access to JWT protected profile and upload endpoints', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .post('/auth/profile/photo')
      .attach('file', Buffer.from('image'), 'photo.png')
      .expect(401);
    expect(authService.uploadProfilePhoto).not.toHaveBeenCalled();
  });

  it('allows a valid bearer token to access the current profile', async () => {
    const token = await jwt.signAsync({ sub: 'actor-1' });
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.user.id).toBe('actor-1'));
  });

  it('keeps login, refresh, and account activation public', async () => {
    await request(app.getHttpServer()).post('/auth/login').send({}).expect(200);
    await request(app.getHttpServer()).post('/auth/refresh').send({}).expect(200);
    await request(app.getHttpServer())
      .post('/auth/activate-account')
      .send({})
      .expect(200);
    expect(authService.login).toHaveBeenCalled();
    expect(authService.refresh).toHaveBeenCalled();
    expect(activationService.activate).toHaveBeenCalled();
  });

  it('keeps password recovery endpoints public', async () => {
    await request(app.getHttpServer())
      .post('/auth/forgot-password')
      .send({ email: 'actor@example.test' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/auth/password-reset/send-otp')
      .send({ token: 'challenge' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/auth/password-reset/verify-otp')
      .send({ token: 'challenge', otp: '123456' })
      .expect(200);
    expect(passwordResetService.requestEmailReset).toHaveBeenCalled();
    expect(passwordResetService.sendWhatsappOtp).toHaveBeenCalled();
    expect(passwordResetService.verifyWhatsAppOtp).toHaveBeenCalled();
  });

  it('keeps public registration accessible without the AuthModule guard', async () => {
    await request(app.getHttpServer())
      .post('/registration')
      .send({})
      .expect(201);
    expect(registrationService.create).toHaveBeenCalled();
  });
});
