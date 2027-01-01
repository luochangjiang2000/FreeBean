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
        let device = CommandLine.arguments.count == 5
        view.callAsyncJavaScript("""
          const el = id => document.getElementById(id)
          if (document.documentElement.lang !== lang) el('lang').click()
          if (device) {
            const files = [60240,763820,181400,25720,54240].map((sizeBytes,i)=>({
              fileId:1700000000+(1-i)*15360, sizeBytes
            }))
            // Two new files among three matching exports. Never use real BLE or preferences.
            files[2].fileId += 3600
            Object.assign(modules.d3200BrowserClient.D3200BrowserClient.prototype,{
              async connect(){},
              snapshot(){return {files,connected:true,device:{
                firmwareVersion:'04.92',battery:90,boxBattery:80,
                freeMemoryKb:6815744,totalMemoryKb:8388608
              }}}
            })
            el('connect').click()
            for (let i=0;i<50&&el('lang').disabled;i++) await new Promise(r=>setTimeout(r,10))
            el('files').rows[0].querySelector('strong').click()
            el('files').rows[2].querySelector('strong').click()
          } else {
            el('files').rows[1].querySelector('strong').click()
          }
          return document.querySelectorAll('tbody tr').length===5 &&
            document.querySelectorAll('tbody tr[aria-selected=true]').length===(device?2:1) &&
            (device ? !el('copy').hidden && !el('copy').disabled && !el('metrics').hidden : !el('locate').hidden) &&
            el('bar').scrollWidth<=el('bar').clientWidth+1 &&
            document.documentElement.lang===lang && !!crypto.subtle
        """, arguments:["device":device,"lang":lang], in:nil, in:.page) { result in
            guard case .success(let ok) = result, ok as? Bool == true else {print("Preview failed",result);exit(1)}
            self.view.takeSnapshot(with:nil) { image,_ in
                guard let tiff=image?.tiffRepresentation,
                      let png=NSBitmapImageRep(data:tiff)?.representation(using:.png,properties:[:]),
                      (try? png.write(to:self.destination)) != nil else {exit(1)}
                print("Preview OK",lang,device ? "recorder" : "local")
                exit(0)
            }
        }
    }
}
let application=NSApplication.shared
let args=CommandLine.arguments
guard args.count == 4 || (args.count == 5 && args[4] == "device"), ["zh-CN","en","flow"].contains(args[3]) else { exit(2) }
let preview=Preview(URL(fileURLWithPath:args[1]),URL(fileURLWithPath:args[2]),args[3])
DispatchQueue.main.asyncAfter(deadline:.now()+10){exit(1)}
application.run()
