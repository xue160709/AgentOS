import AVFoundation
import Darwin
import Foundation
import Speech

final class SpeechCLI: NSObject, SFSpeechRecognizerDelegate {
  private let outputQueue = DispatchQueue(label: "agentos.speech.output")
  private var outputHandle: FileHandle = .standardOutput
  private var outputDescriptor: Int32?
  private var audioEngine = AVAudioEngine()
  private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
  private var recognitionTask: SFSpeechRecognitionTask?
  private var speechRecognizer: SFSpeechRecognizer?
  private var latestText = ""
  private var isRecording = false
  private var isStopping = false
  private var didEmitFinal = false
  private var hasInputTap = false
  private var fallbackFinalTimer: Timer?
  private var currentStatus = "idle"
  private var recognitionGeneration = 0

  func run() {
    if let socketPath = Self.argumentValue(for: "--socket") {
      runWithSocket(path: socketPath)
      RunLoop.main.run()
      return
    }

    runWithStandardInput()
    RunLoop.main.run()
  }

  private func runWithStandardInput() {
    emit([
      "type": "ready",
      "status": "idle",
      "locale": Locale.current.identifier,
    ])

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      while let line = readLine(strippingNewline: true) {
        DispatchQueue.main.async {
          self?.handleCommandLine(line)
        }
      }
      DispatchQueue.main.async {
        self?.shutdown(exitCode: 0)
      }
    }
  }

  private func runWithSocket(path: String) {
    let socketDescriptor = socket(AF_UNIX, SOCK_STREAM, 0)
    guard socketDescriptor >= 0 else {
      writeStderr("Failed to create IPC socket.")
      shutdown(exitCode: 1)
      return
    }

    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let maxPathLength = MemoryLayout.size(ofValue: address.sun_path)
    guard path.utf8.count < maxPathLength else {
      writeStderr("IPC socket path is too long.")
      close(socketDescriptor)
      shutdown(exitCode: 1)
      return
    }

    _ = path.withCString { pointer in
      withUnsafeMutablePointer(to: &address.sun_path.0) { destination in
        strncpy(destination, pointer, maxPathLength - 1)
      }
    }

    let addressLength = socklen_t(MemoryLayout<sa_family_t>.size + path.utf8.count + 1)
    let connectResult = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
        connect(socketDescriptor, sockaddrPointer, addressLength)
      }
    }

    guard connectResult == 0 else {
      writeStderr("Failed to connect IPC socket.")
      close(socketDescriptor)
      shutdown(exitCode: 1)
      return
    }

    outputDescriptor = socketDescriptor
    emit([
      "type": "ready",
      "status": "idle",
      "locale": Locale.current.identifier,
    ])

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      var buffer = Data()
      var readBuffer = [UInt8](repeating: 0, count: 4096)
      while true {
        let bytesRead = Darwin.read(socketDescriptor, &readBuffer, readBuffer.count)
        if bytesRead <= 0 { break }
        buffer.append(readBuffer, count: bytesRead)

        while let newlineRange = buffer.firstRange(of: Data([0x0A])) {
          let lineData = buffer.subdata(in: 0..<newlineRange.lowerBound)
          buffer.removeSubrange(0..<newlineRange.upperBound)
          guard let line = String(data: lineData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                !line.isEmpty
          else {
            continue
          }
          DispatchQueue.main.async {
            self?.handleCommandLine(line)
          }
        }
      }
      DispatchQueue.main.async {
        self?.shutdown(exitCode: 0)
      }
    }
  }

  private func handleCommandLine(_ line: String) {
    guard
      let data = line.data(using: .utf8),
      let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let command = payload["command"] as? String
    else {
      emitError(code: "bad_command", message: "Command must be a JSON object with a command field.")
      return
    }

    switch command {
    case "start":
      let locale = payload["locale"] as? String
      let requiresOnDevice = (payload["requiresOnDevice"] as? Bool) ?? true
      startRecognition(localeIdentifier: locale, requiresOnDevice: requiresOnDevice, requestedGeneration: payload["generation"] as? Int)
    case "stop":
      stopRecognition()
    case "cancel":
      cancelRecognition(emitIdle: true)
    case "quit":
      shutdown(exitCode: 0)
    default:
      emitError(code: "unknown_command", message: "Unknown command: \(command)")
    }
  }

  private func startRecognition(localeIdentifier: String?, requiresOnDevice: Bool, requestedGeneration: Int?) {
    if isRecording || isStopping {
      emitStatus(currentStatus)
      return
    }

    recognitionGeneration = max(recognitionGeneration + 1, requestedGeneration ?? 0)
    let generation = recognitionGeneration
    latestText = ""
    didEmitFinal = false
    isStopping = false
    emitStatus("requesting_permission", generation: generation)

    SFSpeechRecognizer.requestAuthorization { [weak self] speechStatus in
      guard let self else { return }
      DispatchQueue.main.async {
        guard self.recognitionGeneration == generation else { return }
        guard speechStatus == .authorized else {
          self.emitAuthorizationError(speechStatus, generation: generation)
          return
        }

        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
          DispatchQueue.main.async {
            guard let self else { return }
            guard self.recognitionGeneration == generation else { return }
            guard granted else {
              self.emitError(code: "microphone_denied", message: "Microphone permission was denied.", generation: generation)
              self.emitStatus("idle")
              return
            }
            self.beginRecognition(localeIdentifier: localeIdentifier, requiresOnDevice: requiresOnDevice, generation: generation)
          }
        }
      }
    }
  }

  private func beginRecognition(localeIdentifier: String?, requiresOnDevice: Bool, generation: Int) {
    guard recognitionGeneration == generation else { return }
    let locale = Locale(identifier: localeIdentifier?.isEmpty == false ? localeIdentifier! : Locale.current.identifier)
    guard let recognizer = SFSpeechRecognizer(locale: locale) else {
      emitError(code: "recognizer_unavailable", message: "Speech recognizer is unavailable for locale \(locale.identifier).", generation: generation)
      emitStatus("idle")
      return
    }

    guard recognizer.isAvailable else {
      emitError(code: "recognizer_not_available", message: "Speech recognizer is not currently available.", generation: generation)
      emitStatus("idle")
      return
    }

    var supportsOnDevice = false
    if #available(macOS 10.15, *) {
      supportsOnDevice = recognizer.supportsOnDeviceRecognition
    }

    if requiresOnDevice && !supportsOnDevice {
      emitError(
        code: "on_device_unavailable",
        message: "On-device speech recognition is unavailable for locale \(locale.identifier).",
        generation: generation
      )
      emitStatus("idle", extra: [
        "locale": locale.identifier,
        "supportsOnDevice": supportsOnDevice,
      ])
      return
    }

    speechRecognizer = recognizer
    speechRecognizer?.delegate = self

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    if #available(macOS 13.0, *) {
      request.addsPunctuation = true
    }
    if #available(macOS 10.15, *) {
      request.requiresOnDeviceRecognition = requiresOnDevice
    }
    recognitionRequest = request

    let inputNode = audioEngine.inputNode
    let recordingFormat = inputNode.outputFormat(forBus: 0)
    guard recordingFormat.sampleRate > 0, recordingFormat.channelCount > 0 else {
      emitError(code: "audio_input_unavailable", message: "No usable audio input format is available.", generation: generation)
      cleanupRecognition()
      emitStatus("idle")
      return
    }

    if hasInputTap {
      inputNode.removeTap(onBus: 0)
      hasInputTap = false
    }
    inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak request] buffer, _ in
      request?.append(buffer)
    }
    hasInputTap = true

    recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
      DispatchQueue.main.async {
        self?.handleRecognitionResult(result: result, error: error, generation: generation)
      }
    }

    do {
      audioEngine.prepare()
      try audioEngine.start()
      isRecording = true
      emitStatus("listening", extra: [
        "locale": locale.identifier,
        "supportsOnDevice": supportsOnDevice,
        "requiresOnDevice": requiresOnDevice,
      ])
    } catch {
      emitError(code: "audio_start_failed", message: error.localizedDescription, generation: generation)
      cleanupRecognition()
      emitStatus("idle")
    }
  }

  private func stopRecognition() {
    guard isRecording || recognitionRequest != nil else {
      // 授权回调可能晚于停止操作，废弃旧代次后才允许再次开始。
      cancelRecognition(emitIdle: true)
      return
    }

    isStopping = true
    isRecording = false
    let generation = recognitionGeneration
    emitStatus("transcribing")
    stopAudio()
    recognitionRequest?.endAudio()

    fallbackFinalTimer?.invalidate()
    fallbackFinalTimer = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in
      guard let self, self.recognitionGeneration == generation, self.isStopping, !self.didEmitFinal else { return }
      // A partial result is editable live text, never an acknowledgement to send.
      self.emitError(code: "recognition_timeout", message: "没有收到最终识别结果，请重新录音。", generation: generation)
      self.cleanupRecognition()
      self.emitStatus("idle")
    }
  }

  private func cancelRecognition(emitIdle: Bool) {
    recognitionGeneration += 1
    fallbackFinalTimer?.invalidate()
    isRecording = false
    isStopping = false
    stopAudio()
    recognitionTask?.cancel()
    cleanupRecognition()
    if emitIdle {
      emitStatus("idle")
    }
  }

  private func handleRecognitionResult(result: SFSpeechRecognitionResult?, error: Error?, generation: Int) {
    guard recognitionGeneration == generation, recognitionRequest != nil else { return }
    if let result {
      latestText = result.bestTranscription.formattedString
      if result.isFinal {
        emitFinalIfNeeded(generation: generation)
        cleanupRecognition()
        emitStatus("idle")
        return
      }
      emit([
        "type": "partial",
        "text": latestText,
        "generation": generation,
      ])
    }

    if let error {
      emitError(code: "recognition_failed", message: error.localizedDescription, generation: generation)
      cleanupRecognition()
      emitStatus("idle")
    }
  }

  private func emitFinalIfNeeded(generation: Int) {
    guard !didEmitFinal else { return }
    didEmitFinal = true
    emit([
      "type": "final",
      "text": latestText,
      "generation": generation,
    ])
  }

  private func stopAudio() {
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    if hasInputTap {
      audioEngine.inputNode.removeTap(onBus: 0)
      hasInputTap = false
    }
  }

  private func cleanupRecognition() {
    // 自然结束和异常路径也需要真正移除音频 tap。
    stopAudio()
    fallbackFinalTimer?.invalidate()
    fallbackFinalTimer = nil
    isRecording = false
    isStopping = false
    recognitionRequest = nil
    recognitionTask = nil
    speechRecognizer?.delegate = nil
    speechRecognizer = nil
  }

  private func emitAuthorizationError(_ status: SFSpeechRecognizerAuthorizationStatus, generation: Int) {
    switch status {
    case .denied:
      emitError(code: "speech_denied", message: "Speech recognition permission was denied.", generation: generation)
    case .restricted:
      emitError(code: "speech_restricted", message: "Speech recognition is restricted on this device.", generation: generation)
    case .notDetermined:
      emitError(code: "speech_not_determined", message: "Speech recognition permission is not determined.", generation: generation)
    case .authorized:
      break
    @unknown default:
      emitError(code: "speech_unknown_authorization", message: "Speech recognition authorization failed.", generation: generation)
    }
    emitStatus("idle")
  }

  private func emitStatus(_ status: String, extra: [String: Any] = [:], generation: Int? = nil) {
    currentStatus = status
    var payload = extra
    payload["type"] = "status"
    payload["status"] = status
    payload["generation"] = generation ?? recognitionGeneration
    emit(payload)
  }

  private func emitError(code: String, message: String, generation: Int? = nil) {
    emit([
      "type": "error",
      "code": code,
      "message": message,
      "generation": generation ?? recognitionGeneration,
    ])
  }

  private func emit(_ payload: [String: Any]) {
    let handle = outputHandle
    let descriptor = outputDescriptor
    outputQueue.async {
      guard JSONSerialization.isValidJSONObject(payload) else { return }
      do {
        let data = try JSONSerialization.data(withJSONObject: payload, options: [])
        if let descriptor {
          self.writeAll(data, to: descriptor)
          self.writeAll(Data([0x0A]), to: descriptor)
        } else {
          handle.write(data)
          handle.write(Data([0x0A]))
        }
      } catch {
        let fallback = #"{"type":"error","code":"json_encode_failed","message":"Failed to encode helper event."}"# + "\n"
        if let data = fallback.data(using: .utf8) {
          if let descriptor {
            self.writeAll(data, to: descriptor)
          } else {
            handle.write(data)
          }
        }
      }
    }
  }

  private func writeAll(_ data: Data, to descriptor: Int32) {
    data.withUnsafeBytes { rawBuffer in
      guard let baseAddress = rawBuffer.baseAddress else { return }
      var writtenBytes = 0
      while writtenBytes < rawBuffer.count {
        let result = Darwin.write(
          descriptor,
          baseAddress.advanced(by: writtenBytes),
          rawBuffer.count - writtenBytes
        )
        if result <= 0 { break }
        writtenBytes += result
      }
    }
  }

  private func writeStderr(_ message: String) {
    if let data = "\(message)\n".data(using: .utf8) {
      FileHandle.standardError.write(data)
    }
  }

  private func shutdown(exitCode: Int32) {
    cancelRecognition(emitIdle: false)
    if let descriptor = outputDescriptor {
      close(descriptor)
      outputDescriptor = nil
    }
    fflush(stdout)
    exit(exitCode)
  }

  private static func argumentValue(for flag: String) -> String? {
    let arguments = CommandLine.arguments
    guard let index = arguments.firstIndex(of: flag),
          arguments.indices.contains(index + 1)
    else {
      return nil
    }
    return arguments[index + 1]
  }
}

let speechCLI = SpeechCLI()
speechCLI.run()
