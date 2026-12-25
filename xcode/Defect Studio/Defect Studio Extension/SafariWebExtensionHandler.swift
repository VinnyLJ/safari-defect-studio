//
//  SafariWebExtensionHandler.swift
//  Defect Studio Extension
//
//  Hardened, minimal native messaging handler.
//

import AppKit
import Foundation
import SafariServices
import os

private enum NativeAction: String, CaseIterable {
    case ping
    case openHostApp = "open_host_app"
}

private let logger = Logger(
    subsystem: "com.local.defect-studio.Extension",
    category: "native-messaging"
)

private let maxRequestIdLength = 64

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let rawMessage: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            rawMessage = request?.userInfo?[SFExtensionMessageKey]
        } else {
            rawMessage = request?.userInfo?["message"]
        }

        guard let payload = rawMessage as? [String: Any],
              let actionRaw = payload["action"] as? String else {
            logger.debug("native request rejected code=INVALID_REQUEST")
            finish(context, with: errorResponse(id: nil, code: "INVALID_REQUEST", message: "Request must be an object with a string 'action'."))
            return
        }

        let requestId: String?
        if let rawId = payload["id"] {
            guard let idString = rawId as? String, idString.count <= maxRequestIdLength else {
                logger.debug("native request rejected code=INVALID_ID")
                finish(context, with: errorResponse(id: nil, code: "INVALID_ID", message: "Optional 'id' must be a string up to \(maxRequestIdLength) characters."))
                return
            }
            requestId = idString
        } else {
            requestId = nil
        }

        guard let action = NativeAction(rawValue: actionRaw) else {
            logger.debug("native request rejected code=UNKNOWN_ACTION")
            finish(context, with: errorResponse(id: requestId, code: "UNKNOWN_ACTION", message: "Unsupported native action."))
            return
        }

        switch action {
        case .ping:
            let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "3.1.2"
            let data: [String: Any] = [
                "version": version,
                "osVersion": ProcessInfo.processInfo.operatingSystemVersionString,
                "capabilities": NativeAction.allCases.map(\.rawValue)
            ]
            logger.debug("native action=\(action.rawValue, privacy: .public) status=ok")
            finish(context, with: okResponse(id: requestId, action: action.rawValue, data: data))

        case .openHostApp:
            let hostAppURL = Bundle.main.bundleURL
                .deletingLastPathComponent() // PlugIns
                .deletingLastPathComponent() // Contents
                .deletingLastPathComponent() // Defect Studio.app

            guard hostAppURL.pathExtension == "app" else {
                logger.error("native action=\(action.rawValue, privacy: .public) status=error code=HOST_APP_NOT_FOUND")
                finish(context, with: errorResponse(id: requestId, code: "HOST_APP_NOT_FOUND", message: "Containing companion app could not be resolved."))
                return
            }

            let config = NSWorkspace.OpenConfiguration()
            config.activates = true
            NSWorkspace.shared.openApplication(at: hostAppURL, configuration: config) { [weak self] _, error in
                guard let self = self else { return }
                if error != nil {
                    logger.error("native action=\(action.rawValue, privacy: .public) status=error code=OPEN_FAILED")
                    self.finish(context, with: self.errorResponse(id: requestId, code: "OPEN_FAILED", message: "Failed to open companion app."))
                } else {
                    logger.debug("native action=\(action.rawValue, privacy: .public) status=ok")
                    self.finish(context, with: self.okResponse(id: requestId, action: action.rawValue, data: nil))
                }
            }
        }
    }

    private func okResponse(id: String?, action: String, data: [String: Any]?) -> [String: Any] {
        var body: [String: Any] = ["ok": true, "action": action]
        if let id = id { body["id"] = id }
        if let data = data { body["data"] = data }
        return body
    }

    private func errorResponse(id: String?, code: String, message: String) -> [String: Any] {
        var body: [String: Any] = [
            "ok": false,
            "error": ["code": code, "message": message]
        ]
        if let id = id { body["id"] = id }
        return body
    }

    private func finish(_ context: NSExtensionContext, with payload: [String: Any]) {
        let response = NSExtensionItem()
        if #available(iOS 15.0, macOS 11.0, *) {
            response.userInfo = [SFExtensionMessageKey: payload]
        } else {
            response.userInfo = ["message": payload]
        }
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
