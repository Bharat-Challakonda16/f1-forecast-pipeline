import { LoadingCar } from "../motion";

export default function SimStatus({ status, error }: { status: string; error: string | null }) {
  if (error)
    return (
      <p className="notice">
        The simulator couldn't start: {error} Reload the page to try again.
      </p>
    );
  return (
    <LoadingCar
      text={
        <>
          {status || "Starting the simulator…"}{" "}
          <span className="caption">The simulator runs in your browser; the first visit downloads about 15 MB.</span>
        </>
      }
    />
  );
}
