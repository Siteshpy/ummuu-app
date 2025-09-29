// App.test.js - basic smoke test
import { render, screen } from "@testing-library/react";
import App from "./App";

test("renders traffic demo heading", () => {
  render(<App />);
  const heading = screen.getByText(/Traffic Demo — React Adaptive Controller/i);
  expect(heading).toBeInTheDocument();
});
