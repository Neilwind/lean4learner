import Lean.Elab.Frontend

open Lean Elab

/- One JSON request per line. Only the imported environment survives a request.
   The server supplies the setup and declaration header from its own course data. -/
private structure Request where
  setup : String
  source : String
  name : String
  deriving FromJson

private def reply (msgs : MessageLog) (axioms : Option (Array Name) := none) : IO Json := do
  let diagnostics ← msgs.toList.mapM (fun msg => liftM msg.toJson)
  return Json.mkObj [
    ("messages", toJson diagnostics),
    ("axioms", toJson (axioms.map (·.map Name.toString)))
  ]

-- Inspect parsed tokens, so that a line comment about 'sorry' remains harmless.
private def restricted (stx : Syntax) : Bool :=
  match stx with
  | .atom _ val =>
    ["sorry", "admit", "run_tac", "by_elab", "run_cmd", "run_meta", "run_elab",
     "set_option", "native_decide", "unsafe", "where", "termination_by",
     "decreasing_by", "eval%"].contains val
  | .ident _ _ id _ =>
    [`sorryAx, `IO, `BaseIO, `EIO, `unsafeCast, `unsafeCoerce, `native,
     `Lean, `System].any (·.isPrefixOf (id.replacePrefix `_root_ .anonymous))
  | _ => false

private def check (env : Environment) (req : Request) : IO Json := do
  let opts := ({} : Options).setBool `Elab.async false
  let setupCtx := Parser.mkInputContext ("namespace Lesson\n" ++ req.setup ++ "\n") "Setup.lean"
  let setup ← Elab.IO.processCommands setupCtx {} (Command.mkState env {} opts)
  if setup.commandState.messages.hasErrors then return ← reply setup.commandState.messages

  -- Parse the entire candidate before elaboration. Never execute another command
  -- after the exercise, even if indentation or semicolons would normally allow it.
  let ctx := Parser.mkInputContext req.source "Proof.lean"
  let state := { setup.commandState with messages := {} }
  let scope := state.scopes.head!
  let pmctx := { env := state.env, options := scope.opts, currNamespace := scope.currNamespace,
                 openDecls := scope.openDecls : Parser.ParserModuleContext }
  let (cmd, ps, msgs) := Parser.parseCommand ctx pmctx {} {}
  let (next, _, msgs) := Parser.parseCommand ctx pmctx ps msgs
  if msgs.hasErrors then return ← reply msgs
  let reject := fun (node : Syntax) (reason : String) => reply <| msgs.add {
    fileName := ctx.fileName
    pos := ctx.fileMap.toPosition (node.getPos?.getD ps.pos)
    data := reason
  }
  unless cmd.isOfKind ``Parser.Command.declaration && next.isOfKind ``Parser.Command.eoi do
    return ← reject next "请只填写 by 后的证明，不要添加其他声明或命令。"
  if let some banned := cmd.find? restricted then
    return ← reject banned "这里仅接受完整的 Lean 证明，不可使用占位符、元编程、原生执行或外部操作。"

  let name := `Lesson ++ req.name.toName
  let run : Frontend.FrontendM (Option (Array Name)) := do
    Frontend.elabCommandAtFrontend cmd
    let result ← Frontend.getCommandState
    if result.messages.hasErrors || !result.env.contains name then return none
    some <$> Frontend.runCommandElabM (collectAxioms name)
  let (axioms, result) ← (run { inputCtx := ctx }).run {
    commandState := state, parserState := ps, cmdPos := 0
  }
  reply result.commandState.messages axioms

unsafe def main : IO Unit := do
  initSearchPath (← findSysroot)
  enableInitializersExecution
  let env ← importModules #[{module := `Std}] {} 0 (loadExts := true)
  let env := env.setMainModule `LeanCourse
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  stdout.putStrLn "READY"
  stdout.flush
  repeat
    let line ← stdin.getLine
    if line.isEmpty then break
    try
      let req ← IO.ofExcept (Json.parse line >>= fromJson?)
      let result ← check env req
      stdout.putStrLn result.compress
    catch _ =>
      stdout.putStrLn "{}"
    stdout.flush
