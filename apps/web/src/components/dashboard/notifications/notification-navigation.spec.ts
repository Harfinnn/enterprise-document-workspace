import { describe, expect, it } from "vitest";

import { resolveNotificationNavigation } from "./notification-navigation.ts";

describe("resolveNotificationNavigation", () => {
  it("routes DOCUMENT_APPROVAL_REQUEST to approval-inbox when allowed", () => {
    const target = resolveNotificationNavigation(
      {
        type: "DOCUMENT_APPROVAL_REQUEST",
        data: { approvalRequestId: "appr-1" },
      },
      {
        allowedMenus: ["overview", "approval-inbox"],
        permissions: [],
      },
    );

    expect(target).toEqual({ menu: "approval-inbox", requestId: "appr-1" });
  });

  it("blocks DOCUMENT_APPROVAL_REQUEST when user lacks approval-inbox menu", () => {
    const target = resolveNotificationNavigation(
      {
        type: "DOCUMENT_APPROVAL_REQUEST",
        data: { approvalRequestId: "appr-1" },
      },
      {
        allowedMenus: ["overview", "documents"],
        permissions: [],
      },
    );

    expect(target).toBeNull();
  });

  it("routes DOCUMENT_APPROVAL_RESULT to approval-history with fallback to approval-inbox", () => {
    expect(
      resolveNotificationNavigation(
        { type: "DOCUMENT_APPROVAL_RESULT", data: { approvalRequestId: "a-2" } },
        { allowedMenus: ["approval-history", "approval-inbox"], permissions: [] },
      ),
    ).toEqual({ menu: "approval-history", requestId: "a-2" });

    expect(
      resolveNotificationNavigation(
        { type: "DOCUMENT_APPROVAL_RESULT", data: { approvalRequestId: "a-2" } },
        { allowedMenus: ["approval-inbox"], permissions: [] },
      ),
    ).toEqual({ menu: "approval-inbox", requestId: "a-2" });
  });

  it("routes SIGNATURE_REQUEST_SUBMITTED to incoming tab for Document Control", () => {
    const target = resolveNotificationNavigation(
      {
        type: "SIGNATURE_REQUEST_SUBMITTED",
        data: { requestId: "sig-1", targetTab: "incoming" },
      },
      {
        allowedMenus: ["signature-management"],
        permissions: ["signature.read", "signature.review"],
      },
    );

    expect(target).toEqual({
      menu: "signature-management",
      tab: "incoming",
      requestId: "sig-1",
    });
  });

  it("falls back to history tab for SIGNATURE_REQUEST_SUBMITTED when user lacks signature.review", () => {
    const target = resolveNotificationNavigation(
      {
        type: "SIGNATURE_REQUEST_SUBMITTED",
        data: { requestId: "sig-1", targetTab: "incoming" },
      },
      {
        allowedMenus: ["signature-management"],
        permissions: ["signature.read", "signature.history.read"],
      },
    );

    expect(target).toEqual({
      menu: "signature-management",
      tab: "history",
      requestId: "sig-1",
    });
  });

  it("routes SIGNATURE_REQUEST_FORWARDED and SIGNATURE_REQUEST_UPDATED to tasks for signers", () => {
    const permissions = ["signature.read", "signature.execute", "signature.history.read"];

    expect(
      resolveNotificationNavigation(
        { type: "SIGNATURE_REQUEST_FORWARDED", data: { requestId: "sig-2" } },
        { allowedMenus: ["signature-management"], permissions },
      ),
    ).toEqual({
      menu: "signature-management",
      tab: "tasks",
      requestId: "sig-2",
    });

    expect(
      resolveNotificationNavigation(
        { type: "SIGNATURE_REQUEST_UPDATED", data: { requestId: "sig-3" } },
        { allowedMenus: ["signature-management"], permissions },
      ),
    ).toEqual({
      menu: "signature-management",
      tab: "tasks",
      requestId: "sig-3",
    });
  });

  it("routes SIGNATURE_REQUEST_COMPLETED, CANCELLED, RETURNED, and DECISION appropriately", () => {
    const permissions = ["signature.read", "signature.history.read", "signature.review"];

    for (const type of [
      "SIGNATURE_REQUEST_COMPLETED",
      "SIGNATURE_REQUEST_CANCELLED",
      "SIGNATURE_REQUEST_RETURNED",
      "SIGNATURE_REQUEST_DECISION",
    ]) {
      expect(
        resolveNotificationNavigation(
          { type, data: { requestId: "sig-4" } },
          { allowedMenus: ["signature-management"], permissions },
        ),
      ).toEqual({
        menu: "signature-management",
        tab: "history",
        requestId: "sig-4",
      });
    }
  });

  it("returns null for unauthorized signature menus or unknown notification types", () => {
    expect(
      resolveNotificationNavigation(
        { type: "SIGNATURE_REQUEST_COMPLETED", data: { requestId: "sig-4" } },
        { allowedMenus: ["overview"], permissions: ["signature.read"] },
      ),
    ).toBeNull();

    expect(
      resolveNotificationNavigation(
        { type: "UNKNOWN_TYPE", data: { requestId: "x-1" } },
        { allowedMenus: ["overview", "signature-management"], permissions: ["signature.read"] },
      ),
    ).toBeNull();
  });
});
