"""Standalone reader/editor, independent of X and browser extension."""
import tkinter as tk
from tkinter import ttk,messagebox,simpledialog,filedialog
import sys, webbrowser
from pathlib import Path
from core import EXPORT_FORMATS,Library,LibraryError,valid_url


def export_with_picker(parent, lib, fmt, filters):
    if not isinstance(fmt, str) or fmt not in EXPORT_FORMATS:
        raise LibraryError("書き出し形式が正しくありません。")
    label, suffix = EXPORT_FORMATS[fmt]
    path = filedialog.asksaveasfilename(
        parent=parent, title=f"名前を付けて保存（{label}）",
        initialfile=f"twitaku{suffix}", defaultextension=suffix,
        filetypes=[(label, f"*{suffix}")], confirmoverwrite=True,
    )
    if not path:
        return {"cancelled": True}
    return lib.export(fmt, filters, destination=path)

def run(smoke=False):
    from host import library,store_config,app_root
    root=tk.Tk();root.title("ツイ拓");root.geometry("1160x780");root.minsize(850,600)
    icon_path=app_root()/"icon.ico"
    if icon_path.is_file():root.iconbitmap(default=str(icon_path))
    if smoke:root.withdraw()
    try:lib=library()
    except LibraryError:
        path=filedialog.askdirectory(title="保存データのフォルダー",initialdir=str(app_root()))
        if not path:root.destroy();return
        try:lib=Library(path,create=True);store_config(path)
        except Exception as e:messagebox.showerror("保存庫を開けません",str(e));root.destroy();return
    style=ttk.Style();style.theme_use("clam")
    style.configure(".",font=("Yu Gothic UI",10),background="#faf8fa",foreground="#302a30")
    style.configure("TButton",padding=(12,7))
    style.configure("Accent.TButton",background="#c13c77",foreground="white")
    style.configure("Treeview",rowheight=34,fieldbackground="white",background="white")
    style.map("Treeview",background=[("selected","#f9d9e7")],foreground=[("selected","#38202b")])
    state={"lib":lib,"current":None,"offset":0,"total":0,"busy":False}
    status=tk.StringVar();query=tk.StringVar();view=tk.StringVar(value="すべて");category=tk.StringVar(value="すべての分類")
    views={"すべて":"all","未分類":"uncategorized","ごみ箱":"trash"}
    outer=ttk.Frame(root,padding=18);outer.pack(fill="both",expand=True)
    top=ttk.Frame(outer);top.pack(fill="x")
    ttk.Label(top,text="ツイ拓",font=("Yu Gothic UI",22,"bold")).pack(side="left")
    controls=ttk.Frame(outer,padding=(0,16,0,12));controls.pack(fill="x")
    vf=ttk.Combobox(controls,textvariable=view,values=list(views),state="readonly",width=10);vf.pack(side="left",padx=(0,8))
    cf=ttk.Combobox(controls,textvariable=category,state="readonly",width=17);cf.pack(side="left",padx=(0,8))
    entry=ttk.Entry(controls,textvariable=query);entry.pack(side="left",fill="x",expand=True,padx=(0,8))
    panes=ttk.Panedwindow(outer,orient="horizontal");panes.pack(fill="both",expand=True)
    left=ttk.Frame(panes);right=ttk.Frame(panes,padding=(18,0,0,0));panes.add(left,weight=1);panes.add(right,weight=1)
    tree=ttk.Treeview(left,columns=("title","date"),show="headings",selectmode="extended")
    tree.heading("title",text="投稿");tree.heading("date",text="保存日");tree.column("title",width=360);tree.column("date",width=95,stretch=False)
    scroll=ttk.Scrollbar(left,orient="vertical",command=tree.yview);tree.configure(yscrollcommand=scroll.set);scroll.pack(side="right",fill="y");tree.pack(fill="both",expand=True)
    pagination=ttk.Frame(left);pagination.pack(fill="x",pady=8);page_label=ttk.Label(pagination);page_label.pack(side="left")
    author=ttk.Label(right,font=("Yu Gothic UI",12,"bold"),wraplength=430);author.pack(anchor="w",pady=(0,8))
    version_box=ttk.Combobox(right,state="readonly",width=40);version_box.pack(fill="x",pady=(0,8))
    body=tk.Text(right,wrap="word",height=12,font=("Yu Gothic UI",11),relief="flat",padx=12,pady=12,bg="white",fg="#302a30");body.pack(fill="both",expand=True)
    ttk.Label(right,text="メモ").pack(anchor="w",pady=(12,4))
    note=tk.Text(right,wrap="word",height=4,font=("Yu Gothic UI",10),relief="solid",bd=1);note.pack(fill="x")
    cats_frame=ttk.Frame(right);cats_frame.pack(fill="x",pady=(0,8));cat_vars={}
    actions=ttk.Frame(right);actions.pack(fill="x")
    ttk.Label(outer,textvariable=status,wraplength=1100).pack(fill="x",pady=(12,0))

    def safe(fn):
        try:return fn()
        except Exception as e:messagebox.showerror("処理できません",str(e),parent=root);return None
    def filters():return {"view":views[view.get()],"query":query.get(),"category_id":next((c["id"] for c in state["lib"].categories() if c["name"]==category.get()),"")}
    def categories_refresh():
        categories=state["lib"].categories();cf["values"]=["すべての分類",*[c["name"] for c in categories]]
        for child in cats_frame.winfo_children():child.destroy()
        cat_vars.clear()
        for i,c in enumerate(categories):
            var=tk.BooleanVar();cat_vars[c["id"]]=var;ttk.Checkbutton(cats_frame,text=c["name"],variable=var).grid(row=i//3,column=i%3,sticky="w",padx=(0,8),pady=2)
    def refresh(reset=False):
        if reset:state["offset"]=0
        data=state["lib"].list(filters(),offset=state["offset"])
        state["total"]=data["total"];tree.delete(*tree.get_children())
        for p in data["items"]:
            title=(p["preview"] or p["url"]).replace("\n"," ")[:85]
            tree.insert("", "end", iid=p["id"],values=(("未分類 · " if not p["category_ids"] else "") + title,p["saved_at"][:10]))
        start=state["offset"]+1 if data["total"] else 0
        page_label.configure(text=f"{start}–{state['offset']+len(data['items'])} / {data['total']}件")
        s=state["lib"].stats();status.set(f"保存先: {s['path']}　全{s['counts']['all']}件　最終バックアップ: {s['last_backup'] or '未作成'}"+("　"+s["backup_error"] if s["backup_error"] else ""))
    def select(event=None):
        selected=tree.selection()
        if not selected:return
        p=state["lib"].get(selected[0]);state["current"]=p
        scope={"visible":"表示本文のみ","full":"全文確認済み","url_only":"本文未取得"}[p["scope"]]
        author.configure(text=f"{p['author'] or '投稿'}　{scope}")
        body.configure(state="normal");body.delete("1.0","end");body.insert("1.0",p["text"] or p["url"]);body.configure(state="disabled")
        note.delete("1.0","end");note.insert("1.0",p["note"])
        for cid,var in cat_vars.items():var.set(cid in p["category_ids"])
        version_box["values"]=["通常表示",*[s["captured_at"]+" / "+s["scope"] for s in p["snapshots"]]];version_box.current(0)
    def version_changed(event=None):
        p=state["current"]
        if not p:return
        idx=version_box.current();text=p["text"] if idx==0 else p["snapshots"][idx-1]["text"]
        body.configure(state="normal");body.delete("1.0","end");body.insert("1.0",text);body.configure(state="disabled")
    def save_detail():
        p=state["current"]
        if not p:return
        updated=state["lib"].update(p["id"],{"note":note.get("1.0","end-1c"),"category_ids":[cid for cid,var in cat_vars.items() if var.get()]},p["revision"])
        state["current"]=updated;refresh();status.set("変更を保存しました。")
    def delete():
        p=state["current"]
        if not p:return
        deleting=not bool(p["deleted_at"])
        if deleting and not messagebox.askyesno("ごみ箱へ移動","投稿を保存庫のごみ箱へ移します。後から戻せます。",parent=root):return
        state["current"]=state["lib"].update(p["id"],{"deleted":deleting},p["revision"]);refresh()
    def add():
        url=simpledialog.askstring("URLを追加","投稿またはページのURL",parent=root)
        if not url:return
        state["lib"].save({"url":url,"scope":"url_only","text":""});view.set("すべて");refresh(True)
    def add_category():
        name=simpledialog.askstring("分類を追加","分類名",parent=root)
        if not name:return
        state["lib"].category(name=name);categories_refresh();refresh()
    def manage_category(delete=False):
        categories=state["lib"].categories()
        name=simpledialog.askstring("分類を削除" if delete else "分類名を変更","対象の分類名",parent=root)
        if name is None:return
        chosen=next((c for c in categories if c["name"]==name),None)
        if not chosen:raise LibraryError("その分類はありません。")
        if delete:
            if not messagebox.askyesno("分類を削除","分類を削除します。投稿本体は残ります。",parent=root):return
            state["lib"].category(category_id=chosen["id"],delete=True)
        else:
            label=simpledialog.askstring("分類名を変更","新しい分類名",initialvalue=name,parent=root)
            if label is None:return
            state["lib"].category(category_id=chosen["id"],name=label)
        category.set("すべての分類");categories_refresh();refresh()
    def export(fmt, *, selected=False):
        ids = list(tree.selection()) if selected else None
        if selected and not ids:
            messagebox.showinfo("書き出し", "一覧で投稿を選んでください。", parent=root)
            return
        if fmt == "image_html" and not selected and not messagebox.askokcancel(
            "まとめて書き出す", "一覧全体では時間・通信量・保存容量が増えます。ファイルにはメモも含まれます。", parent=root
        ):
            return
        target = {"view": "everything", "ids": ids} if selected else filters()
        r = export_with_picker(root, state["lib"], fmt, target)
        if not r.get("cancelled"):
            images = "\n" + " · ".join(r.get("image_counts", [])) if "images" in r else ""
            messagebox.showinfo("書き出しました", f"{r['count']}件{images}\n{r['path']}", parent=root)
    def backup():
        r=state["lib"].backup();refresh();messagebox.showinfo("バックアップ",r["path"],parent=root)
    def import_or_restore(restore=False):
        path=filedialog.askopenfilename(parent=root,title="バックアップを選択" if restore else "JSONを選択",filetypes=[("SQLite","*.sqlite")] if restore else [("JSON","*.json")])
        if not path:return
        prompt="現在の内容をバックアップしてから、選んだ保存庫で復元します。" if restore else "投稿を追加します。重複する投稿は既存の内容を維持します。"
        if not messagebox.askyesno("復元" if restore else "取り込み",prompt,parent=root):return
        result=state["lib"].restore(path) if restore else state["lib"].import_json(path)
        categories_refresh();refresh(True);messagebox.showinfo("完了","復元しました。" if restore else f"{result['imported']}件を追加、{result['skipped']}件をスキップしました。",parent=root)
    def choose():
        path=filedialog.askdirectory(parent=root,title="保存データのフォルダー",initialdir=str(state["lib"].root))
        if not path:return
        exists=(Path(path)/"library.sqlite").exists()
        if not exists and not messagebox.askyesno("保存庫を作成","新しい保存庫を作成しますか？ 現在の保存庫は残ります。",parent=root):return
        new=Library(path,create=not exists);store_config(path);state["lib"].close();state["lib"]=new;state["current"]=None;categories_refresh();refresh(True)
    def navigate(delta):
        offset=max(0,min(max(0,state["total"]-1)//50*50,state["offset"]+delta*50))
        if offset==state["offset"]:return
        state["offset"]=offset
        refresh()
        tree.yview_moveto(0)
    ttk.Button(controls,text="検索",command=lambda:safe(lambda:refresh(True))).pack(side="left")
    ttk.Button(top,text="URLを追加",style="Accent.TButton",command=lambda:safe(add)).pack(side="right")
    ttk.Button(pagination,text="次",command=lambda:safe(lambda:navigate(1))).pack(side="right")
    ttk.Button(pagination,text="前",command=lambda:safe(lambda:navigate(-1))).pack(side="right",padx=6)
    ttk.Button(actions,text="変更を保存",style="Accent.TButton",command=lambda:safe(save_detail)).pack(side="left")
    ttk.Button(actions,text="元投稿",command=lambda:safe(lambda:webbrowser.open(valid_url(state["current"]["url"])) if state["current"] else None)).pack(side="left",padx=8)
    ttk.Button(actions,text="削除／戻す",command=lambda:safe(delete)).pack(side="left")
    detail_tools=ttk.Frame(right);detail_tools.pack(fill="x")
    ttk.Button(detail_tools,text="選んだ投稿を書き出す",
               command=lambda:safe(lambda:export("image_html", selected=True))).pack(side="left")
    def copy_current():
        if state["current"]:
            root.clipboard_clear()
            root.clipboard_append(valid_url(state["current"]["url"]))
            messagebox.showinfo("元投稿", "元投稿のリンクをコピーしました。", parent=root)
    ttk.Button(detail_tools,text="リンクをコピー",command=lambda:safe(copy_current)).pack(side="left",padx=8)

    menu=tk.Menu(root);tools=tk.Menu(menu,tearoff=False);menu.add_cascade(label="保存庫",menu=tools)
    for label,fn in [("分類を追加",add_category),("分類名を変更",lambda:manage_category(False)),("分類を削除",lambda:manage_category(True)),("保存先を変更",choose),("バックアップ",backup),("JSONを取り込む",lambda:import_or_restore(False)),("バックアップから復元",lambda:import_or_restore(True))]:tools.add_command(label=label,command=lambda f=fn:safe(f))
    help_menu=tk.Menu(menu,tearoff=False)
    menu.add_cascade(label="ヘルプ",menu=help_menu)
    app_root = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parents[1]
    help_menu.add_command(label="使い方",command=lambda: webbrowser.open((app_root / "extension" / "help.html").as_uri()))
    exports=tk.Menu(menu,tearoff=False);menu.add_cascade(label="書き出し",menu=exports)
    selected_exports=tk.Menu(exports,tearoff=False)
    exports.add_cascade(label="選んだ投稿",menu=selected_exports)
    for label,fmt in [("Markdown","markdown"),("JSON","json"),("HTML","html"),("画像付きHTML","image_html"),("ブックマークHTML","bookmarks")]:
        selected_exports.add_command(label=label,command=lambda x=fmt:safe(lambda:export(x, selected=True)))
    exports.add_separator()
    for label,fmt in [("Markdown","markdown"),("JSON","json"),("HTML","html"),("画像付きHTML","image_html"),("ブックマークHTML","bookmarks")]:exports.add_command(label=label,command=lambda x=fmt:safe(lambda:export(x)))
    root.configure(menu=menu)
    tree.bind("<<TreeviewSelect>>",lambda e:safe(lambda:select(e)))
    version_box.bind("<<ComboboxSelected>>",lambda e:safe(lambda:version_changed(e)))
    entry.bind("<Return>",lambda e:safe(lambda:refresh(True)))
    vf.bind("<<ComboboxSelected>>",lambda e:safe(lambda:refresh(True)));cf.bind("<<ComboboxSelected>>",lambda e:safe(lambda:refresh(True)))
    def close():
        safe(state["lib"].backup_if_dirty)
        state["lib"].close();root.destroy()
    root.protocol("WM_DELETE_WINDOW",close)
    categories_refresh();safe(lambda:refresh(True))
    if smoke:root.after(150,close)
    root.mainloop()
