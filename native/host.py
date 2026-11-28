"""Entry point: no arguments opens desktop UI; extension origin uses framed protocol."""
from __future__ import annotations
import ctypes, json, os, struct, sys, uuid
from pathlib import Path
from core import Library, LibraryError, APP_VERSION, valid_url
from sync_projection import project, source_id
from mobile_window import pinned, set_pin, window

HOST_NAME="jp.local.x_library"

def app_root():
    return Path(sys.executable).resolve().parent.parent if getattr(sys,"frozen",False) else Path(__file__).resolve().parent.parent

def config_path():
    return app_root()/"settings.json"

def load_config():
    try:return json.loads(config_path().read_text(encoding="utf-8-sig"))
    except (FileNotFoundError,json.JSONDecodeError) as e:raise LibraryError("初期設定がありません。ツイ拓のPC版を開いて保存先を設定してください。") from e

def store_config(root):
    target=Path(root).resolve()
    config={"version":1,"library_path":str(target)}
    path=config_path();tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(config,ensure_ascii=False,indent=2),encoding="utf-8")
    os.replace(tmp,path)

def library():
    return Library(load_config()["library_path"])

def picker(action,lib,params=None):
    import tkinter as tk
    from tkinter import filedialog,messagebox
    window=tk.Tk();window.withdraw();window.attributes("-topmost",True)
    try:
        if action=="export_as":
            from desktop import export_with_picker
            return export_with_picker(window, lib, params.get("format"), params.get("filters"))
        if action=="choose_library":
            path=filedialog.askdirectory(parent=window,title="保存データのフォルダー",initialdir=str(lib.root))
            if not path:return {"cancelled":True}
            target=Path(path)
            exists=(target/"library.sqlite").exists()
            if not exists and not messagebox.askyesno("保存庫を作成",f"このフォルダーに新しい保存庫を作成しますか？\n{path}\n現在の保存庫は残ります。",parent=window):return {"cancelled":True}
            new=Library(path,create=not exists);new.close();store_config(path)
            return {"path":str(target)}
        if action in ("import","restore"):
            restore=action=="restore"
            path=filedialog.askopenfilename(parent=window,title="バックアップを選択" if restore else "JSONを選択",filetypes=[("SQLiteバックアップ","*.sqlite")] if restore else [("ツイ拓JSON","*.json")])
            if not path:return {"cancelled":True}
            text="現在の保存庫をこのバックアップの内容で復元します。復元前のバックアップも残します。" if restore else "JSONの投稿を追加します。同じ投稿がある場合は、既存のメモと状態を保って追加をスキップします。"
            if not messagebox.askyesno("復元" if restore else "取り込み",text+"\n\n"+path,parent=window):return {"cancelled":True}
            return lib.restore(path) if restore else lib.import_json(path)
    finally:window.destroy()
    raise LibraryError("操作が正しくありません。")

def dispatch(request):
    if not isinstance(request,dict) or request.get("version")!=1 or not isinstance(request.get("action"),str):raise LibraryError("通信形式に対応していません。")
    action=request["action"];p=request.get("params",{})
    if not isinstance(p,dict):raise LibraryError("要求の形式が正しくありません。")
    lib=library()
    try:
        if action in ("sync_index", "sync_record"):
            return project(lib, action, p)
        if action in ("sync_window", "sync_window_part", "sync_window_cleanup"):
            return window(lib, action, p)
        if action == "mobile_pin":
            return set_pin(lib, p)
        if action == "sync_folders":
            if p.get("source") != source_id(lib):
                raise LibraryError("分類の同期先が変わりました。保存先を確認してください。")
            return lib.sync_folders(p.get("edits"))
        if action=="ping":return {"app_version":APP_VERSION,"protocol":1,**lib.stats()}
        if action=="list":return lib.list(p.get("filters"),offset=p.get("offset",0),limit=p.get("limit",50))
        if action=="get":
            record=lib.get(p.get("id"));record["snapshots"]=[{k:s[k] for k in ("id","captured_at","scope")} for s in record["snapshots"]]
            record["mobile_pin"]=pinned(lib,record["id"])
            return record
        if action=="save":return lib.save(p.get("post"),p.get("category_ids"),p.get("important",False),p.get("operation_id"),liked=p.get("liked",False))
        if action=="update":
            record=lib.update(p.get("id"),p.get("changes"),p.get("revision"));record["snapshots"]=[{k:s[k] for k in ("id","captured_at","scope")} for s in record["snapshots"]]
            record["mobile_pin"]=pinned(lib,record["id"])
            return record
        if action=="snapshot":
            record=lib.get(p.get("post_id"))
            found=next((s for s in record["snapshots"] if s["id"]==p.get("id")),None)
            if not found:raise LibraryError("取得版が見つかりません。")
            return found
        if action=="categories":return lib.categories()
        if action=="organization_rows":return lib.organization_rows(p.get("query",""),offset=p.get("offset",0),limit=p.get("limit",50),uncategorized=p.get("uncategorized",False))
        if action=="organize":return lib.organize(p.get("assignments"))
        if action=="category":return lib.category(category_id=p.get("id"),name=p.get("name"),delete=p.get("delete",False))
        if action=="stats":return lib.stats()
        if action=="statuses":return lib.statuses(p.get("source_ids"))
        if action=="backup":return lib.backup()
        if action=="export":return lib.export(p.get("format"),p.get("filters"))
        if action=="export_as":return picker(action,lib,p)
        if action in ("choose_library","import","restore"):return picker(action,lib)
        if action=="open_folder":os.startfile(lib.root);return {"opened":True}
        if action=="open_export":
            filename=p.get("filename","")
            if not isinstance(filename,str) or Path(filename).name!=filename or Path(filename).suffix not in (".md",".json",".html"):raise LibraryError("書き出しファイルが正しくありません。")
            path=(lib.root/"exports"/filename).resolve()
            if path.parent!=(lib.root/"exports").resolve() or not path.is_file():raise LibraryError("書き出しが見つかりません。")
            os.startfile(path);return {"opened":True}
        if action=="open_desktop":
            import subprocess
            args=[sys.executable,"--ui"] if getattr(sys,"frozen",False) else [sys.executable,str(Path(__file__)),"--ui"]
            subprocess.Popen(args,creationflags=0x08000000)
            return {"opened":True}
        raise LibraryError("未対応の操作です。")
    finally:lib.close()

class Pipe:
    """Use inherited Win32 handles even in a windowed executable (sys.stdin is None)."""
    def __init__(self):
        if os.name=="nt":
            from ctypes import wintypes
            self.k=ctypes.WinDLL("kernel32",use_last_error=True)
            self.k.GetStdHandle.argtypes=[wintypes.DWORD];self.k.GetStdHandle.restype=wintypes.HANDLE
            self.k.ReadFile.argtypes=[wintypes.HANDLE,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(wintypes.DWORD),ctypes.c_void_p]
            self.k.WriteFile.argtypes=self.k.ReadFile.argtypes
            self.input=self.k.GetStdHandle(-10 & 0xffffffff);self.output=self.k.GetStdHandle(-11 & 0xffffffff)
        else:self.input=sys.stdin.buffer;self.output=sys.stdout.buffer

    def read(self,size):
        data=bytearray()
        while len(data)<size:
            if os.name=="nt":
                buf=ctypes.create_string_buffer(size-len(data));count=ctypes.c_ulong()
                ok=self.k.ReadFile(self.input,buf,len(buf),ctypes.byref(count),None)
                if not ok or not count.value:break
                chunk=buf.raw[:count.value]
            else:
                chunk=self.input.read(size-len(data))
                if not chunk:break
            data.extend(chunk)
        return bytes(data)

    def write(self,data):
        if os.name=="nt":
            offset=0
            while offset<len(data):
                chunk=data[offset:];buf=ctypes.create_string_buffer(chunk);count=ctypes.c_ulong()
                if not self.k.WriteFile(self.output,buf,len(chunk),ctypes.byref(count),None) or not count.value:raise OSError("Native pipe closed")
                offset+=count.value
        else:self.output.write(data);self.output.flush()

def native_loop():
    pipe=Pipe()
    while True:
        header=pipe.read(4)
        if not header:return
        if len(header)!=4:return
        length=struct.unpack("<I",header)[0]
        if length>1024*1024:return
        raw=pipe.read(length)
        if len(raw)!=length:return
        request=None
        try:
            request=json.loads(raw.decode("utf-8"))
            response={"ok":True,"data":dispatch(request),"id":request.get("id")}
        except LibraryError as e:response={"ok":False,"error":str(e),"id":request.get("id") if isinstance(request,dict) else None}
        except Exception:
            response={"ok":False,"error":"処理できませんでした。保存先・ファイル形式・空き容量を確認してください。","id":request.get("id") if isinstance(request,dict) else None}
        payload=json.dumps(response,ensure_ascii=False,separators=(",",":")).encode("utf-8")
        if len(payload)>950000:payload=json.dumps({"ok":False,"error":"表示する情報が大きすぎます。書き出しを利用してください。"},ensure_ascii=False).encode()
        pipe.write(struct.pack("<I",len(payload))+payload)

def native():
    try:native_loop()
    finally:
        try:
            l=library()
            try:l.backup_if_dirty()
            finally:l.close()
        except Exception:pass

def main():
    if "--init" in sys.argv:
        i=sys.argv.index("--init");root=sys.argv[i+1]
        l=Library(root,create=True);l.close();store_config(root);return
    if any(x.startswith("chrome-extension://") for x in sys.argv[1:]):
        manifest=json.loads((app_root()/"native-manifest.json").read_text(encoding="utf-8-sig"))
        origin=next(x for x in sys.argv[1:] if x.startswith("chrome-extension://"))
        if origin not in manifest["allowed_origins"]:return
        native();return
    if "--native-test" in sys.argv:native();return
    from desktop import run
    run(smoke="--smoke-ui" in sys.argv)

if __name__=="__main__":main()
