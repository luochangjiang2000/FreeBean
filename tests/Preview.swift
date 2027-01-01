// Render the packaged interface with synthetic metadata in an isolated WebView.
// No Bluetooth or folder access: only an in-memory stand-in for the host.
import AppKit
import WebKit

final class Preview: NSObject, WKNavigationDelegate {
    let view: WKWebView
    let destination: URL
    init(_ html: URL, _ dest: URL, _ language: String) {
        destination = dest
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        var fixture = """
        window.freebean={call:async(op)=> {
          if(op==='language')return true;
          if(op!=='list') throw Error('no device access in preview');
          return {folder:'~/Music/FreeBean',records:[763820,181400,25720,54240,854000].map((ms,i)=>({
            stage:'imported', id:1700000000-i*15360, ms, marks:[[1200,3600],[2400],[],[3000,6400,7000],[]][i]
          }))};
        }}
        """
        if language == "flow" {
            fixture = "window.freebean={call:async()=>({folder:'',records:[]})}"
        }
        config.userContentController.addUserScript(WKUserScript(source:fixture,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        view = WKWebView(frame: NSRect(x:0,y:0,width:language == "flow" ? 840 : 1040,height:language == "flow" ? 560 : 730),configuration:config)
        view.appearance = NSAppearance(named:.aqua)
        super.init()
        view.navigationDelegate=self
        view.loadFileURL(html,allowingReadAccessTo:html.deletingLastPathComponent())
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let lang = CommandLine.arguments[3]
        if lang == "flow" {
            let test = try! String(contentsOf:destination, encoding:.utf8)
            view.callAsyncJavaScript(test, arguments:[:], in:nil, in:.page) { result in
                switch result {
                case .success(let ok):
                    guard ok as? Bool == true else {exit(1)}
                    print("Selection, keyboard, playback, transfer cancellation, filtering, export and recovery passed")
                    exit(0)
                case .failure(let error): print(error as NSError); exit(1)
                }
            }
            return
        }
        view.evaluateJavaScript("""
          if(document.documentElement.lang!=='\(lang)') document.getElementById('lang').click();
          document.querySelector('tbody tr:nth-child(2) strong')?.click();
          document.querySelectorAll('tbody tr').length===5 && !document.getElementById('connect').disabled &&
          document.documentElement.lang==='\(lang)' && !!crypto.subtle
        """) { value,err in
            guard value as? Bool == true else {print("Preview failed",err as Any);exit(1)}
            self.view.takeSnapshot(with:nil) { image,_ in
                guard let tiff=image?.tiffRepresentation,
                      let png=NSBitmapImageRep(data:tiff)?.representation(using:.png,properties:[:]),
                      (try? png.write(to:self.destination)) != nil else {exit(1)}
                print("Preview OK",lang)
                exit(0)
            }
        }
    }
}
let application=NSApplication.shared
let args=CommandLine.arguments
guard args.count == 4, ["zh-CN","en","flow"].contains(args[3]) else { exit(2) }
let preview=Preview(URL(fileURLWithPath:args[1]),URL(fileURLWithPath:args[2]),args[3])
DispatchQueue.main.asyncAfter(deadline:.now()+10){exit(1)}
application.run()
