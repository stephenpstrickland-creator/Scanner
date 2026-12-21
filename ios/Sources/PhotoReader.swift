import UIKit
import Vision

/// Takes a photo (pump display or receipt) and reads the text on it with Apple's on-device text recognition:
/// no internet, no account, nothing leaves the phone. Hands back each line of text with where it sits on the
/// photo (0...1, top-left origin) and a small JPEG of the picture to keep with the entry.
final class PhotoReader: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private weak var presenter: UIViewController?
    private var done: ((String) -> Void)?

    init(presenter: UIViewController) { self.presenter = presenter }

    /// `done` gets a JSON string: {"lines":[{"t":"14.200","x":..,"y":..,"w":..,"h":..}], "image":"data:image/jpeg;base64,..."}, or "null" if cancelled.
    func start(done: @escaping (String) -> Void) {
        guard let presenter = presenter else { done("null"); return }
        self.done = done
        let picker = UIImagePickerController()
        picker.sourceType = UIImagePickerController.isSourceTypeAvailable(.camera) ? .camera : .photoLibrary
        picker.delegate = self
        picker.allowsEditing = false
        presenter.present(picker, animated: true)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        finish("null")
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        guard let img = info[.originalImage] as? UIImage else { finish("null"); return }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let big = PhotoReader.scaled(img, maxSide: 2000)
            let small = PhotoReader.scaled(img, maxSide: 480)
            let lines = PhotoReader.readText(big)
            var out: [String: Any] = ["lines": lines]
            if let jpg = small.jpegData(compressionQuality: 0.6) { out["image"] = "data:image/jpeg;base64," + jpg.base64EncodedString() }
            let json = (try? JSONSerialization.data(withJSONObject: out)).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            DispatchQueue.main.async { self?.finish(json) }
        }
    }

    private func finish(_ json: String) {
        let d = done
        done = nil
        d?(json)
    }

    static func scaled(_ img: UIImage, maxSide: CGFloat) -> UIImage {
        let s = img.size, k = min(1, maxSide / max(s.width, s.height))
        let size = CGSize(width: (s.width * k).rounded(), height: (s.height * k).rounded())
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1
        return UIGraphicsImageRenderer(size: size, format: fmt).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
    }

    static func readText(_ img: UIImage) -> [[String: Any]] {
        guard let cg = img.cgImage else { return [] }
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = false            // numbers, not words
        req.minimumTextHeight = 0.02
        let handler = VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:])
        do { try handler.perform([req]) } catch { return [] }
        let obs = req.results ?? []
        return obs.compactMap { o -> [String: Any]? in
            guard let t = o.topCandidates(1).first?.string else { return nil }
            let b = o.boundingBox   // origin bottom-left, 0...1
            return ["t": t, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height]
        }
    }
}
