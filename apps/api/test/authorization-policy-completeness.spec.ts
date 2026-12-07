import 'reflect-metadata';
import { APP_GUARD, MetadataScanner, Reflector } from '@nestjs/core';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

import { AppModule } from '../src/app.module.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/guards/roles.guard.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import {
  EXPECTED_GLOBAL_GUARDS,
  ROUTE_POLICY_MANIFEST,
  type RoutePolicyManifestEntry,
} from '../src/authorization/route-policy-manifest.js';

const ROLES_KEY = 'edw:required-roles';
const PERMISSIONS_KEY = 'edw:required-permissions';
const methodNames = Object.entries(RequestMethod)
  .filter(([, value]) => typeof value === 'number')
  .reduce<Record<number, string>>((result, [name, value]) => {
    result[value as number] = name;
    return result;
  }, {});

interface DiscoveredRoute extends RoutePolicyManifestEntry {
  handlerFunction: Function;
  controllerType: Function;
  effectiveRoles: string[];
  effectivePermissions: string[];
}

function discoverRegisteredModules(root: Function) {
  const visited = new Set<Function>();
  const controllers = new Set<Function>();

  const visit = (entry: any) => {
    const moduleType = entry?.module ?? entry;
    if (typeof moduleType !== 'function' || visited.has(moduleType)) return;
    visited.add(moduleType);

    for (const controller of Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      moduleType,
    ) ?? []) {
      controllers.add(controller);
    }
    for (const imported of Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      moduleType,
    ) ?? []) {
      visit(imported);
    }
  };

  visit(root);
  return { visited, controllers };
}

function normalizePath(controllerPath: unknown, handlerPath: unknown) {
  const segments = [controllerPath, handlerPath]
    .flatMap((part) => (Array.isArray(part) ? part : [part]))
    .flatMap((part) => String(part ?? '').split('/'))
    .filter(Boolean);
  return `/api/${segments.join('/')}`;
}

function discoverRoutes(): {
  routes: DiscoveredRoute[];
  controllers: Set<Function>;
} {
  const { controllers } = discoverRegisteredModules(AppModule);
  const reflector = new Reflector();
  const scanner = new MetadataScanner();
  const routes: DiscoveredRoute[] = [];

  for (const controllerType of controllers) {
    const controllerPath =
      Reflect.getMetadata(PATH_METADATA, controllerType) ?? '';
    for (const handlerName of scanner.getAllMethodNames(
      controllerType.prototype,
    )) {
      const handlerFunction = (
        controllerType.prototype as Record<string, Function>
      )[handlerName];
      if (typeof handlerFunction !== 'function') continue;

      const handlerPath = Reflect.getMetadata(PATH_METADATA, handlerFunction);
      const requestMethod = Reflect.getMetadata(
        METHOD_METADATA,
        handlerFunction,
      );
      if (handlerPath === undefined || requestMethod === undefined) continue;

      const classGuards =
        Reflect.getMetadata(GUARDS_METADATA, controllerType) ?? [];
      const handlerGuards =
        Reflect.getMetadata(GUARDS_METADATA, handlerFunction) ?? [];
      const effectiveRoles =
        reflector.getAllAndOverride<string[]>(ROLES_KEY, [
          handlerFunction,
          controllerType,
        ]) ?? [];
      const effectivePermissions =
        reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
          handlerFunction,
          controllerType,
        ]) ?? [];
      const throttle = Reflect.getMetadataKeys(handlerFunction)
        .filter((key) => String(key).startsWith('THROTTLER:LIMIT'))
        .map((limitKey) => {
          const name = String(limitKey).slice('THROTTLER:LIMIT'.length);
          return {
            name,
            limit: Reflect.getMetadata(limitKey, handlerFunction),
            ttl: Reflect.getMetadata(`THROTTLER:TTL${name}`, handlerFunction),
          };
        });

      routes.push({
        controller: controllerType.name,
        handler: handlerName,
        method: methodNames[requestMethod],
        path: normalizePath(controllerPath, handlerPath),
        classification: 'PUBLIC',
        requiredRoles: effectiveRoles,
        requiredPermissions: effectivePermissions,
        guards: [...classGuards, ...handlerGuards].map((guard: any) =>
          typeof guard === 'function'
            ? guard.name
            : (guard?.constructor?.name ?? String(guard)),
        ),
        ...(throttle.length ? { throttle } : {}),
        handlerFunction,
        controllerType,
        effectiveRoles,
        effectivePermissions,
      });
    }
  }

  return { routes, controllers };
}

const routeKey = (
  route: Pick<RoutePolicyManifestEntry, 'controller' | 'handler'>,
) => `${route.controller}.${route.handler}`;

function globalGuardNames() {
  const providers =
    Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AppModule) ?? [];
  return providers
    .filter((provider: any) => provider?.provide === APP_GUARD)
    .map(
      (provider: any) =>
        provider.useClass?.name ?? provider.useExisting?.name ?? 'unknown',
    );
}

describe('HTTP authorization policy completeness', () => {
  const { routes, controllers } = discoverRoutes();
  const manifestByKey = new Map(
    ROUTE_POLICY_MANIFEST.map((entry) => [routeKey(entry), entry]),
  );

  it('discovers every controller and route handler from the AppModule graph', () => {
    const discoveredKeys = routes.map(routeKey);
    const manifestKeys = ROUTE_POLICY_MANIFEST.map(routeKey);
    const missing = discoveredKeys.filter((key) => !manifestByKey.has(key));
    const stale = manifestKeys.filter((key) => !discoveredKeys.includes(key));

    expect(missing, `Unregistered routes: ${missing.join(', ')}`).toEqual([]);
    expect(
      stale,
      `Manifest routes not in AppModule: ${stale.join(', ')}`,
    ).toEqual([]);
    expect(new Set(discoveredKeys).size).toBe(discoveredKeys.length);
    expect(manifestByKey.size).toBe(ROUTE_POLICY_MANIFEST.length);
    expect(controllers.size).toBe(11);
    expect(routes).toHaveLength(122);
  });

  it('matches route identity, HTTP method, path, and effective handler/class metadata to the manifest', () => {
    for (const route of routes) {
      const expected = manifestByKey.get(routeKey(route));
      expect(expected, routeKey(route)).toBeDefined();
      expect(
        {
          method: route.method,
          path: route.path,
          requiredRoles: route.effectiveRoles,
          requiredPermissions: route.effectivePermissions,
          guards: route.guards,
          ...(route.throttle ? { throttle: route.throttle } : {}),
        },
        routeKey(route),
      ).toEqual({
        method: expected!.method,
        path: expected!.path,
        requiredRoles: expected!.requiredRoles,
        requiredPermissions: expected!.requiredPermissions,
        guards: expected!.guards,
        ...(expected!.throttle ? { throttle: expected!.throttle } : {}),
      });
    }
  });

  it('requires each classification to match the effective guard and nonempty policy metadata', () => {
    for (const route of routes) {
      const policy = manifestByKey.get(routeKey(route))!;
      const hasJwt = route.guards.includes(JwtAuthGuard.name);
      const hasRolesGuard = route.guards.includes(RolesGuard.name);
      const hasPermissionsGuard = route.guards.includes(PermissionsGuard.name);
      const hasRoles = route.effectiveRoles.length > 0;
      const hasPermissions = route.effectivePermissions.length > 0;

      switch (policy.classification) {
        case 'PUBLIC':
        case 'PUBLIC_CREDENTIAL':
        case 'PUBLIC_THROTTLED':
        case 'TOKEN_CHALLENGE':
          expect(hasJwt, routeKey(route)).toBe(false);
          expect(hasRoles, routeKey(route)).toBe(false);
          expect(hasPermissions, routeKey(route)).toBe(false);
          expect(policy.rationale?.trim(), routeKey(route)).toBeTruthy();
          if (policy.classification === 'PUBLIC_CREDENTIAL') {
            expect(policy.throttle?.length, routeKey(route)).toBeGreaterThan(0);
          }
          if (policy.classification === 'PUBLIC_THROTTLED') {
            expect(policy.throttle?.length, routeKey(route)).toBeGreaterThan(0);
            expect(
              policy.throttle?.every((item) => item.limit > 0 && item.ttl > 0),
              routeKey(route),
            ).toBe(true);
          }
          break;
        case 'JWT_SELF_SERVICE':
          expect(hasJwt, routeKey(route)).toBe(true);
          expect(hasRoles, routeKey(route)).toBe(false);
          expect(hasPermissions, routeKey(route)).toBe(false);
          expect(policy.rationale?.trim(), routeKey(route)).toBeTruthy();
          break;
        case 'JWT_ROLE_ONLY':
          expect(hasJwt && hasRolesGuard, routeKey(route)).toBe(true);
          expect(hasRoles, routeKey(route)).toBe(true);
          expect(hasPermissions, routeKey(route)).toBe(false);
          expect(policy.rationale?.trim(), routeKey(route)).toBeTruthy();
          break;
        case 'JWT_PERMISSION_ONLY':
          expect(hasJwt && hasPermissionsGuard, routeKey(route)).toBe(true);
          expect(hasRoles, routeKey(route)).toBe(false);
          expect(hasPermissions, routeKey(route)).toBe(true);
          break;
        case 'JWT_ROLE_AND_PERMISSION':
          expect(
            hasJwt && hasRolesGuard && hasPermissionsGuard,
            routeKey(route),
          ).toBe(true);
          expect(hasRoles, routeKey(route)).toBe(true);
          expect(hasPermissions, routeKey(route)).toBe(true);
          break;
        case 'JWT_PERMISSION_AND_RESOURCE_POLICY':
          expect(hasJwt && hasPermissionsGuard, routeKey(route)).toBe(true);
          expect(hasPermissions, routeKey(route)).toBe(true);
          expect(policy.resourcePolicy?.trim(), routeKey(route)).toBeTruthy();
          break;
      }
    }
  });

  it('records global guards explicitly without making authentication global', () => {
    expect(globalGuardNames()).toEqual(EXPECTED_GLOBAL_GUARDS);
    expect(EXPECTED_GLOBAL_GUARDS).toEqual(['ThrottlerGuard']);
  });

  it('preserves the intended role-only, permission-only, and role-plus-permission exceptions', () => {
    const byKey = new Map(
      ROUTE_POLICY_MANIFEST.map((entry) => [routeKey(entry), entry]),
    );
    expect(byKey.get('DashboardController.getOverview')).toMatchObject({
      classification: 'JWT_ROLE_ONLY',
      requiredRoles: ['IT_SUPERADMIN'],
      requiredPermissions: [],
    });
    expect(byKey.get('AuthController.auditCheck')).toMatchObject({
      classification: 'JWT_PERMISSION_ONLY',
      requiredRoles: [],
      requiredPermissions: ['audit.read'],
    });
    expect(
      byKey.get('UsersController.findDocumentUploadDepartments'),
    ).toMatchObject({
      classification: 'JWT_ROLE_AND_PERMISSION',
      requiredRoles: ['IT_SUPERADMIN', 'DOCUMENT_CONTROL'],
      requiredPermissions: ['document.upload'],
    });
    expect(byKey.get('DepartmentsController.getWorkflowOptions')).toMatchObject(
      {
        classification: 'JWT_ROLE_AND_PERMISSION',
        requiredRoles: ['IT_SUPERADMIN', 'DOCUMENT_CONTROL'],
        requiredPermissions: ['approval.workflow.manage'],
      },
    );
  });
});
