export function GET(request: Request) {
  return Response.redirect(new URL("/vibration/workspace.html", request.url), 307);
}
