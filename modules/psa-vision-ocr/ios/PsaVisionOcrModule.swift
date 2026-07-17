import ExpoModulesCore
import Vision

public class PsaVisionOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PsaVisionOcr")

    Constants([
      "isSupported": true
    ])

    AsyncFunction("extractTextObservations") { (url: URL, promise: Promise) in
      do {
        let imageData = try Data(contentsOf: url)
        guard let image = UIImage(data: imageData), let cgImage = image.cgImage else {
          throw Exception.init(name: "PsaVisionOcrError", description: "Could not load image data")
        }

        let requestHandler = VNImageRequestHandler(cgImage: cgImage)
        let request = VNRecognizeTextRequest { (request, error) in
          guard let observations = request.results as? [VNRecognizedTextObservation] else {
            return promise.resolve([])
          }

          let results = observations.compactMap { observation -> [String: Any]? in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            let box = observation.boundingBox
            // Vision's boundingBox has its origin at the bottom-left with Y
            // increasing upward. Flip to a conventional top-left origin with
            // Y increasing downward here, so JS-side row/column reconstruction
            // doesn't need to know about Vision's coordinate convention.
            return [
              "text": candidate.string,
              "confidence": candidate.confidence,
              "boundingBox": [
                "x": Double(box.origin.x),
                "y": Double(1.0 - box.origin.y - box.size.height),
                "width": Double(box.size.width),
                "height": Double(box.size.height)
              ]
            ]
          }

          promise.resolve(results)
        }

        // Explicit, not just relying on defaults: language correction nudges
        // recognized text toward English dictionary words, which corrupts
        // cert numbers, grade-label abbreviations ("NM-MT"), and qualifier
        // codes — exactly the non-dictionary tokens this app depends on.
        // Correction is also a no-op outside .accurate mode, so setting
        // recognitionLevel here is what makes disabling it deterministic.
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false

        try requestHandler.perform([request])
      } catch {
        promise.reject(error)
      }
    }
  }
}
