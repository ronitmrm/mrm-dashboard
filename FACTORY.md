# Factory and app workflow — review draft

This review draft separates what the app currently records from the factory process described in the interview. Each **UI** line names the visible route; access depends on the signed-in person. Differences and open meanings are listed at the end.

## Part lifecycle currently represented

1. **Customer demand.** Sales logs an Enquiry and its parts. Technical Review decides whether a part is feasible, an existing Product, or cannot be quoted. New parts go through Design; existing parts can reuse their approved Product. **UI:** Operational Entry → Data Entry → Commercial Entries → Enquiries → Log Enquiry → Send To Technical Review; Costing → Technical Review → Design Tasks.
2. **Part definition and price.** Design completes the Product details, BOM, files and controls. Product Parameter Costing sets the Product cost; Customer Parameter Costing sets the price for this customer and enquiry. Sales sends the complete quotation and follows it up. **UI:** Costing → Design Tasks → Start Task → Start Design → Design Complete → Product Parameter Costing → Customer Parameter Costing → Sales → Send Full Enquiry.
3. **Customer order.** The customer's Purchase Order is logged or imported. Each line is matched to a quoted part; price differences are decided. A Proforma Invoice is generated, sent and approved to release the order. **UI:** Operational Entry → Data Entry → Commercial Entries → Purchase Orders → open PO → Po Lines And Quote Decisions → Proforma Invoice → Approve Pi And Release Order.
4. **Production order and material.** A Work Order line is entered or imported for a production unit; its Job Card identifies the line. Raw Material inward is recorded against that Job Card. These are separate operational entries; the inspected commercial order flow does not itself create the Work Order. **UI:** Operational Entry → Data Entry → production unit → Work Order; then Raw Material Inward. Production unit → Job Cards → open Job Card.
5. **Plan and prepare.** The selected route, setup, cycle, tooling, machine, quality and calendar masters make the Job Card plannable. The planner can change priorities, routes and machines, and review the effect on other work. Store allocation of usable tools can constrain the plan. **UI:** Master Data → Data Entry → production unit → relevant master; production unit → Part Readiness / Planning Control / Planner Actions / Machine Detail.
6. **Run the part.** Shop Floor confirms material at the machine. Machinist setting, Quality approval and machine start follow; CNC omits Pre Setting. An operator's Production Session records output, downtime and rejection. Good output from an earlier setup is work in progress for the next route step. **UI:** production unit → Shop Floor Tasks → Machinist → Quality Control → Production Sessions → Start Session / Session Register.
7. **Inspect and finish.** First-piece and hourly checks are saved against production. Rejections can also be recorded at Checking, Assembly or Quality Control. Each planned setup is explicitly completed. The Job Card combines output, quality, downtime, material and delivery history. **UI:** production unit → First Piece Inspection / Quality Control / Job Cards → open Job Card; Quality Control → Rejection Entry.
8. **Ready for dispatch.** Only a Job Card whose planned setups each have the app's Item Complete mark appears for Dispatch Approval. The selected approver records that approval. The app shows order and dispatch dates, but the inspected workflow ends at approval; it does not document picking, packing, shipment, invoice or carrier handover. **UI:** production unit → Job Cards → Job Card Actions → Dispatch Approval; Production Dashboard → Work Order Dispatch Overview.

## Factory Part lifecycle described so far

1. **Enquiry and Quote.** A Customer can ask about several Parts in one Enquiry. Technical Review checks each line; Design prepares its Drawing and BOM before Product and Customer pricing produce the Quote. **UI:** Operational Entry → Data Entry → Commercial Entries → Enquiries → Send To Technical Review; Costing → Technical Review → Design Tasks → Product Parameter Costing → Customer Parameter Costing → Sales → Send Full Enquiry.
2. **Customer order and PI.** Each Part ordered from the Enquiry gets its own Product UID. Design checks the ordered Part against its BOM. The Customer PO is uploaded here to make a PI; the signed PI and later PO work stay outside this software. **UI:** Operational Entry → Data Entry → Commercial Entries → Purchase Orders → open PO → Proforma Invoice → Generate Pi. The app currently assigns Product UIDs before the PO; no separate after-PO Design recheck was found in the inspected flow.
3. **Department Work Orders.** Purchase issues separate Work Orders to Production, surface finishing and checking, each with its own Job Card. This app records Work Orders for its production units. **UI:** Operational Entry → Data Entry → production unit → Work Order; production unit → Job Cards. No matching surface-finishing or checking Work Order entry was found.
4. **Material and plan.** Production records each Raw Material receipt by date and weight, then plans the Part through one Route option with its Setups, Machines, Cycle Times and Tooling. **UI:** Operational Entry → Data Entry → production unit → RM Inward; production unit → Part Readiness / Planning Control / Planner Actions.
5. **Start a Setup.** The Machinist or Programmer completes Pre Setting where used, Setting and its checklist. QC checks the first pieces and records approval; a worker is assigned and the Machine starts. **UI:** production unit → Shop Floor Tasks → Machinist → Quality Control / First Piece Inspection → Machine Start.
6. **Produce and check.** Production Sessions record Good Output, Rejection and Downtime. Accepted pieces move as WIP to the next Setup; QC checks output hourly. **UI:** production unit → Production Sessions → Session Register; Quality Control → Hourly Quality Check / Rejection Entry; ISO Document → Rejection Register.
7. **Finish and approve.** After every Setup in the chosen Route is complete, the Part is Finished Goods and Item Complete. The Planner checks it and gives Dispatch Approval. **UI:** production unit → Production Sessions → End → Item Complete; Job Cards → Dispatch Approval. The app's Item Complete closes one Setup session, and its approver can also be a Shop Floor employee.

A directly purchased item is still a Part/Product. This software includes it in pricing, but does not process its purchase, receipt or dispatch. **UI:** Costing → Product Parameter Costing → Customer Parameter Costing; later direct-purchase steps are outside this app. The Store purchase flow below concerns Store assets, not directly purchased customer Parts.

## Customer, design and commercial work

- **Maintain customer and commercial reference data.** Staff create, correct, import, review and, where allowed, remove Customers, terms, material rates, process defaults and currency rates. These feed later enquiries and costing; issued documents keep their saved values. **UI:** Master Data → Data Entry / View Records → Universal → Customers or Commercial Pricing Masters.
- **Log and correct an enquiry.** Sales creates a draft with commercial terms and part lines, by form or import. Sales can update or delete unstarted lines, or delete the whole unstarted enquiry. Sending it to Technical Review starts the shared downstream queue; opening it does not. **UI:** Operational Entry → Data Entry → Commercial Entries → Enquiries → Log Enquiry → open enquiry → Add Line / Import Lines / Update Enquiry / Delete Enquiry / Send To Technical Review.
- **Review an enquiry part.** Technical Review records feasibility, an existing Product match, or a clarification need. Feasible parts reach Design; a commercial requote of an existing Product can go straight to Customer Costing. **UI:** Costing → Technical Review → open part → save review; Costing → Sales → Sales Clarification.
- **Design a new part or assembly.** Design starts a released task, checks the existing Portfolio, or fills Product Details, BOM, Files and Design Controls. Draft saves retain progress; Design Complete validates the complete definition and hands it to Product Costing. A Package or Assembly can contain linked existing Products and new components. **UI:** Costing → Design Tasks → Start Task → Select Product or Start Design → Product Details → BOM → Files → Design Controls → Design Complete.
- **Maintain the Product design and drawings.** The Product Portfolio shows the current read-only dossier and released history. Drawing History shows the latest drawing per part and past revisions. A released design or drawing changes through an Engineering Change Note, with Design review and approval; cost-impacting changes continue through costing. **UI:** Costing → Product Portfolio → open Product; Costing → Drawing History; Costing → Engineering Changes → Open An Engineering Change Note → Design.
- **Add an existing BOM component.** The Assembly / Bom Register also lets an authorized user link an existing component Product to an existing Package or Assembly parent with a quantity. **UI:** Costing → Assembly / Bom → Add Component → Add Bom Line.
- **Cost the Product.** Product Costing calculates the Product-owned base cost from material, process and BOM inputs. It can save a draft and complete a task; a completed task passes to Customer Costing. **UI:** Costing → Product Parameter Costing → open task → save draft / complete costing.
- **Cost the customer quote.** Customer Costing adds customer-specific scrap, profit, packaging, shipping and currency choices to the Product cost. Completing the price makes that enquiry part Ready for Sales; a draft stays editable. **UI:** Costing → Customer Parameter Costing → open task → save draft / complete costing.
- **Issue and follow up a quotation.** Sales reviews the whole enquiry, sends one quotation when every line is Ready or Cannot Quote, then records follow-up outcomes and next dates. Sent PDFs, prices and earlier versions remain available. **UI:** Costing → Sales → Sales Task List → Quote Details / Send Full Enquiry → Complete Follow-Up; Costing → Quote Register / Sales → Sent Quotes.
- **Revise a quotation.** Sales requests changes on the existing enquiry. Terms-only changes stay with Sales; price changes return to Customer Costing; technical changes use an ECN and may return through Product Costing. Issuing the new complete quotation closes the request while preserving old versions. **UI:** Operational Entry → View Records → Enquiries → open enquiry → Request Revision; Costing → Engineering Changes / Customer Parameter Costing → Sales → Send Full Enquiry.
- **Receive and decide a customer PO.** Staff log or import the PO and its lines, attach the original, match quoted parts and choose Keep Our Price or Accept PO Price when prices differ. Unmatched lines can create quote requests. A PO can be cancelled with a reason before approval. **UI:** Operational Entry → Data Entry → Commercial Entries → Purchase Orders → open PO → Add Po Line / Excel Line Import → Po Lines And Quote Decisions / Cancellation.
- **Issue and approve a PI.** Once PO lines and price decisions are resolved, staff generate a Proforma Invoice, mark it sent, then approve it to release the order. Sent PDF and spreadsheet are retained. **UI:** Operational Entry → Purchase Orders → open PO → Proforma Invoice → Generate Pi → Mark Pi Sent → Approve Pi And Release Order.
- **Revise prices in bulk.** Product revisions stage Product inputs and send affected customer prices for decisions; Customer revisions stage customer-specific changes. Both show status and read-only completed history. Price Revisions has another controlled staging and completion path; Pricing Input Update offers a previewed Excel route for applicable input changes. **UI:** Costing → Product Bulk Revision / Customer Bulk Revision → Send To Costing → relevant costing queue → complete; Costing → Price Revisions → Create Revision / Stage Selected Prices / Complete Revision; Costing → Pricing → Pricing Input Update.
- **Inspect pricing and website data.** Pricing and Price Revisions show the current Product base and Customer prices. Website Product Data enriches an existing Product for the public catalogue without changing its core Product classification. **UI:** Costing → Pricing / Price Revisions; Master Data → Website Products or Costing → Website Products → Open For Editing → Save Website Product.

## Store and material support

- **Maintain Store identities and prices.** Staff maintain classification, Item Types, locations, suppliers, vendors and supplier price revisions. An Item Type gets a permanent Asset Code; one quoted supplier price is active per supplier and item, with retained history and optional quote PDF. **UI:** Master Data → Data Entry / View Records → Universal → Store Masters → chosen master; Store → Stock → Asset Code → Supplier Quotes.
- **Request a stocked item.** A requester selects coded items, enters quantities and a Department, and submits one numbered request. It joins the allocation queue. **UI:** Store → Stock → Request Items → Continue with Selected Request Items → Request Details → Release Request to Store.
- **Request an item without a code.** A requester describes the missing item. Store later links the request to an existing or newly created Item Type; it cannot be allocated while unresolved. **UI:** Store → New Item Requests → Request a New Item; Store → New Item Request Register → Resolve.
- **Buy Store goods.** Store selects items and effective supplier quotes; the app creates one PO per supplier and retains the issued PDF. A request line can lead to the same Stock order form. **UI:** Store → Stock → Make Purchase Order → Save Supplier Purchase Orders; Store → Requests & Issues → Make Order; Store → Purchase Register.
- **Receive goods.** Store records received quantities against open PO lines, singly or in a selected bulk receipt. Supplier bill and warranty evidence belong to the receipt; non-consumable units get individual IDs. The same Purchase Register shows partial and complete receipt status. **UI:** Store → Purchase Register → Receive Items → Receive Into Main Store; or select lines → Receive Selected.
- **Allocate and issue stock.** Store issues each request line or a same-Department batch from current available stock. Consumables reduce quantity; non-consumables require available individual Unit IDs. Shortages leave the line open and may lead to Make Order. **UI:** Store → Requests & Issues → Request Allocation Queue → Save Allocation / Allocate Selected in Full.
- **Track a physical asset.** Staff open an Asset Code for identity, drawing and supplier quotes, then an individual Unit ID for holder, movement, returns, lifecycle status, maintenance and calibration. A paid repair can create a Repair PO; movement and work history remain with the same unit. **UI:** Store → Stock → Asset Code → Overview / Drawings / Supplier Quotes → Unit ID → Move / Assign Asset / Create Repair PO / Add Timetable / Complete Maintenance / Update Status.

## Production planning and execution

- **Maintain production masters.** Unit-specific route, setup name, cycle, tooling, machine, quality parameters, checklist, holidays and breaks support production. Shared parameters, instruments, maintenance and rejection lists are company-wide. Staff create, edit, import, export and review records; a referenced master needs a valid replacement before deletion. **UI:** Master Data → Data Entry / View Records → production unit or Universal → selected master.
- **Enter a Work Order.** A production unit saves or imports order lines; each Job Card remains its own line, even if PO and part match another line. A line can be cancelled with a reason if its session is closed and it is not already dispatched. **UI:** Operational Entry → Data Entry / View Records → production unit → Work Order; production unit → Job Cards → open Job Card.
- **Record RM inward and shortages.** Each inward entry adds kilograms to a Job Card rather than replacing earlier receipts. The first receipt starts the historical finish baseline; the Job Card shows received and required material. **UI:** Operational Entry → Data Entry / View Records → production unit → RM Inward; production unit → Job Cards → open Job Card → Overview / Delivery.
- **Check readiness and plan the route.** Part Readiness flags missing masters; Planning Control and Machine Detail show route, machine and capacity issues. The current finish estimate changes with remaining output and constraints, while the initial receipt-based planned finish stays historical. **UI:** production unit → Part Readiness → resolve master; Planning Control / Machine Detail / Job Cards.
- **Assess a proposed order.** Before Purchase confirms it, the planner uploads proposed lines, supplies RM-ready dates, calculates tentative dates, reviews feasible combinations and approves a proposal. Approval creates no PO or capacity reservation. **UI:** production unit → Planner Actions → New Action → Order Acceptance Planning → Calculate Tentative Dates → Approve Proposal and Finish.
- **Change the live plan.** The planner can change priority or route, move a setup, add a parallel machine, mark a machine unavailable, or reject RM. The app previews impact and retains decisions for review; unresolved or overdue machine issues return to a review queue. **UI:** production unit → Planner Actions → New Action → choose action → Review Impact → Confirm Decision; Pending Review / Active Machine Issues / Decision History.
- **Place RM and complete setting.** Shop Floor records RM at the machine. Machinist starts Pre Setting where applicable, completes the setup checklist and Setting; Quality approves; Machinist starts the machine. CNC begins with Setting instead of Pre Setting. **UI:** production unit → Shop Floor Tasks / Machinist / Quality Control → action on the machine; Shop Floor Status.
- **Run and close a production session.** Shop Floor selects the planned machine and operator, then starts a shift session. It records downtime and output; Quality records rejected pieces. Closing records weight or machine-counter output and a reason such as Shift Ends or Item Complete. A later shift starts a new session. **UI:** production unit → Production Sessions → Start Session → machine → Start; Session Register → open session → Start/Close downtime / Rejection / End.
- **Handle downtime and breakdown.** A coded downtime stays open until resolved or carried to the next shift. Bulk Breakdown starts downtime on the reviewed running sessions. A machine-linked maintenance breakdown remains open until repair, blocking another session on that machine. **UI:** production unit → Production Sessions → Start downtime / Bulk Breakdown / Unresolved downtime; Maintenance → Mechanical → Start Breakdown / Complete.
- **Correct production evidence.** Authorized staff may correct a closed session's end/output or add missed downtime or rejection with a reason; the correction history remains. Separate operational entry accepts Software Production Output where that form is used. **UI:** production unit → Production Sessions → Session Register → Correct / View Session; Operational Entry → Data Entry → production unit → Software Production Output.
- **Inspect the first part and hourly output.** Quality uses the current unit's inspection parameters, saves first-piece reports and hourly checks, and can correct saved readings with a reason. Saved checks keep the definitions used at the time. **UI:** production unit → First Piece Inspection → report / reports; production unit → Quality Control → Hourly Quality Check → Register / Report.
- **Record further rejections.** Quality records Checking, Assembly or Quality Control rejection against a Job Card. The Rejection Register combines this with setup and in-process rejection events without re-entering those events. **UI:** Quality Control → Rejection Entry → Find Job Card → Rejection entry; ISO Document → Rejection Register.
- **Complete setups and approve dispatch.** Shop Floor closes the final session for a setup as Item Complete. Once every planned setup is complete, an eligible Planner or Shop Floor employee approves the Job Card for dispatch. The Job Card remains the place to review masters, material, setup, output, quality, downtime, delivery and full log. **UI:** production unit → Production Sessions → Session Register → End → Item Complete; production unit → Job Cards → Job Card Actions → Dispatch Approval → open Job Card.

## People, facilities, documents and administration

- **Maintain posts and employees.** HR maintains Departments, Designations, Job Templates, Approved Posts, Combined Approved Posts and Employee Master assignments. Vacant approved posts can create recruitment jobs; employment events and letters stay with the person, even after a replacement. **UI:** Master Data → Data Entry / View Records → Universal → HR; HR & Recruitment → Employee Master / Job Posts.
- **Recruit a candidate.** HR logs a Candidate, assigns one or more candidates to an open Job, tracks conversations, schedules and records interview rounds, then records acceptance or withdrawal. An accepted candidate can receive an Offer Letter and reserve an Approved Post; HR explicitly confirms joining or records Did Not Join. **UI:** Master Data → Data Entry → Universal → HR → Candidates → Log Candidate; HR & Recruitment → Search Candidate → assign to Job Posts → Interview Schedule / Interview Workspace → open Job → appointment action; Employee Master.
- **Correct or close recruitment records.** HR can update candidate details, correct the latest interview assessment or a pending appointment with a reason, close/reopen a Job as allowed, record resignation and replacement, and issue later employment letters at their lifecycle points. History remains available. **UI:** Master Data → View Records → Universal → HR → Candidates → open Candidate; HR & Recruitment → Job Posts → open Job / Interview Workspace / Employee Master.
- **Report and resolve maintenance requests.** An employee submits one problem; a manager approves, rejects or returns it and confirms category and priority. Electrical, Plumbing or Mechanical staff move approved work through In Progress and Completed; the manager closes it. Mechanical also includes scheduled machine tasks and breakdowns. **UI:** Maintenance → All Requests → New Maintenance Request; Manager Approval → decision; Electrical / Plumbing / Mechanical → work list → Complete; Manager Approval → Close.
- **Create and release controlled documents.** Authors save SOPs, policies, work instructions, notices or uploaded controlled documents as drafts. Quality submits them, the responsible manager approves or rejects, and Quality releases an immutable revision. A later change creates a new draft revision; readers see released documents in the Master Document List and published registers where offered. **UI:** Document Templates → document type → Data Entry / View Records → open document → Submit for Approval / Approve / Final Release; ISO Document → Master Document List / relevant published register.
- **Maintain the document index and monitoring.** Quality keeps control metadata, review and record obligations, locations and revision history. A responsible person can confirm due monitoring without copying an external record into the app. **UI:** ISO Document → Master Document List → open document → Control Details / Revisions / Monitoring / Transactions.
- **Read operational ISO registers.** The measuring-instrument list comes from Store Item Types; machine maintenance plan and register come from machine maintenance work. They link back to the owning records. **UI:** ISO Document → Measuring Instrument Register / Machine Maintenance Plan / Machine Maintenance Register.
- **Manage access and retained files.** Administrators create roles, staff login accounts and page/task grants, and can inspect or explicitly delete retained files with a reason. Staff can change their own password. **UI:** Access Administration → Access Administration → Staff Access / Application Roles; Access Administration → Artifacts; Password & Security.
- **Use a personal dashboard.** A user sees permitted work and metrics, adds supported analytics widgets, and arranges or removes their own widgets. This does not change factory records. **UI:** Dashboard → My Dashboard / My Analytics / My Workspace → Add to My Dashboard.

## Domain model

These are the factory meanings supplied in the interview. The workflows above describe the app's current coverage.

### Demand and identity

- **Part:** An item MRMPL supplies to a Customer, whether MRMPL manufactures it or buys it directly.
- **Product:** Another name for a Part at MRMPL.
- **Customer:** A company that buys Products from MRMPL.
- **Enquiry:** A customer's document or request asking MRMPL to quote for Parts.
- **Enquiry Line:** One Part for which the Customer requests a quote within an Enquiry. One Enquiry can have several different Parts.
- **Technical Review:** The feasibility check for each Enquiry Line. A Part that can be made moves on to Design work.
- **Sales Clarification:** A request for Sales to obtain missing or corrected Enquiry Line information from the Customer so work can continue.
- **Product UID:** MRMPL's unique code for each ordered Part/Product, assigned after the Customer Purchase Order arrives. One Enquiry Number may cover several Parts; every Part ordered from it receives its own Product UID.
- **Customer Part Code:** The Customer's own identity code for a Part, distinct from MRMPL's Product UID.
- **Customer Purchase Order:** A customer's order for Parts that MRMPL must make or buy and dispatch to that Customer.
- **Work Order:** An order from Purchase to one internal production, surface-finishing or checking department to carry out work. Each department receives and enters its own Work Order.
- **Job Card:** A unique code assigned to each department's Work Order so its production and rejection can be tracked.

### Part structure and design

- **List:** An individual Part rather than an assembled Part. Several List Parts may be joined into an Assembly or Package.
- **Assembly:** An intermediate joined set of Parts that still needs more Parts to become a complete Package.
- **Package:** A complete assembled Part made from at least two List Parts, possibly through an intermediate Assembly.
- **Product Type:** Classification of a manufactured Part as Barstock, Forged, Moulded or Punching.
- **Production Type:** Where or how the Part is obtained or produced: Direct Purchase, CNC, Conventional, M/C Assembly for an Assembly, or Assembly for a Package.
- **BOM:** Bill of Material; the description of every Part, including Lists, Assemblies, Packages and directly purchased Parts. It covers components and manufacturing details such as weight, process and blank piece weight.
- **Design Dossier:** Another name for a Part's BOM.
- **Design Task:** Design's work to prepare a Part's Drawing and BOM, including its Raw Material, size, grade and blank piece weight.
- **Product Portfolio:** The collection of MRMPL Products across all Customers, rather than a separate portfolio for each Customer.
- **Route:** A path for making a Part in a Production Unit. One Part can have alternative Routes. Each Route option lists its Setups, their order and the Machine used at each Setup.
- **Setup:** A production step within a Route, carried out on its specified Machine with the required Tooling.
- **Cycle Time:** The time taken to machine the Part at one Setup.
- **Tooling:** The tools required to carry out a particular Setup.
- **Drawing:** A drawing for a Part, tool or asset.
- **Revision:** A changed version of an official document, price, Drawing, BOM or Design Dossier.
- **ECN:** Engineering Change Note; a record used when a Part needs a design change, such as its process, Drawing, weight, Raw Material or grade.

### Commercial documents and prices

- **Product Base Price:** The Product's INR-per-piece amount for its own production processes or direct purchase, plus its components if it is a Package or Assembly, before Customer-specific pricing.
- **Product Parameter Costing:** Costing based on the Part's own parameters, without Customer-specific choices. The Product's result is shared across Customers.
- **Customer Parameter Costing:** Pricing the Part for one Customer using Customer-specific choices, such as profit percentage. Different Customers can have different prices for the same Product.
- **Customer Price:** The price offered for a Product to a particular Customer.
- **Quote:** The quotation MRMPL creates from a Customer Enquiry.
- **Commercial Requote:** A new Quote requested by the same Customer for a Part previously quoted to that Customer.
- **Quote Revision:** An updated version of a Quote sent to the Customer.
- **Price Revision:** An MRMPL-initiated change to a previously offered price, sent to the Customer without waiting for a new Quote request.
- **Product Bulk Revision:** A bulk change to Product parameters used in pricing.
- **Customer Bulk Revision:** A bulk change to Customer-specific parameters used in pricing.
- **Pricing Register:** The combined view of prices MRMPL has given to all its Customers.
- **Website Product Data:** The information maintained for each Part shown in MRMPL's website Product Portfolio.
- **Proforma Invoice (PI):** A document made from the Customer Purchase Order that confirms its prices or records agreed changes. The Customer signs it outside this software before later PO work begins.

### Factory resources and people

- **Production Unit:** A department where Parts are produced.
- **Raw Material:** The rods used to manufacture Parts in production departments.
- **Store Item Type:** The classification of an item kept in Store. It receives a unique number used to track the item, its documents and its movements.
- **Machine:** Equipment in a Production Unit used either to manufacture Parts directly or to support production.
- **Employee Assignment:** An Employee's placement in a particular Approved Job Post.
- **Approved Post:** A position created for a role in the organization, to which an Employee can be assigned.
- **Job Template:** The roles and responsibilities defined for a Job and assigned to a Post.
- **Combined Approved Post:** Several roles combined into one Post when a single Employee will handle them.
- **Job:** A position or role in the organization.
- **Job Post:** A recruitment opening for an Approved Post.
- **Candidate:** A person seeking to join MRMPL who enters the interview process. They become an Employee when HR confirms they have joined.
- **Employee Master:** The master view of Posts and their Employee assignments, including who has joined or resigned.
- **Interview Assessment:** The assessment recorded for each separate interview round.
- **Appointment:** The state after all three interview rounds are approved and the Candidate is appointed; it remains until HR confirms that the person has joined.
- **Offer Letter:** The official letter given to a Candidate who has passed all three interview rounds.
- **Controlled Document:** An organizational document created for certification or another activity carried out at MRMPL.
- **Document Template:** A template used to create a particular document or form.
- **Master Document List:** The list of procedures, work instructions, forms and other documents MRMPL creates or maintains.
- **SOP:** Standard Operating Procedure.
- **Released Revision:** A revision made official through a separate release step; making a revision does not release it automatically.
- **Monitoring Obligation:** A due review or record-keeping check tied to a Controlled Document.
- **Record Frequency:** How often data in a particular form or document must be updated.
- **Retention Period:** How long records for a particular form or document must be kept.
- **Measuring Instrument Register:** A separate view of existing Store assets categorized as measuring instruments. It does not create duplicate asset records.
- **Machine Maintenance Plan:** A table of planned maintenance for Machines.
- **Machine Maintenance Register:** A record of completed Machine maintenance, both planned work and Breakdown repairs.

### Store identities and purchasing

- **Asset Code:** The unique code generated for an asset type in the Store department. Units of the same type share this code.
- **Consumable:** A Store asset issued without an expected return. Store tracks its quantity under the shared Asset Code rather than giving each piece a Unit ID.
- **Non Consumable:** A Store asset whose individual units receive Unit IDs and can be returned to Store.
- **Unit ID:** The individual identity given to each unit of a Non Consumable asset, separate from its shared Asset Code.
- **Physical Asset:** One actual Non Consumable unit in Store, with its own Unit ID. Several identical units can share one Asset Code while each remains a separate Physical Asset.
- **Supplier:** A source from which Store obtains its assets.
- **Supplier Price:** A Supplier's price for a particular Store asset; the same asset may have different prices from different Suppliers.
- **Supplier Quote:** The Supplier's quotation for a Store asset.
- **Store Purchase Order:** An order the Store department creates for assets it needs to buy from a Supplier.
- **Repair Purchase Order:** An order used when a Store asset is sent outside MRMPL for repair.
- **Receipt:** The record of assets received against a Store Purchase Order. Received quantities then appear in Stock.
- **Stock:** The Store view showing the current available quantity of each asset.
- **Store Location:** The place within Store where a particular asset is kept.
- **Request:** A person's or department's request to Store for Consumable or Non Consumable assets.
- **New Item Request:** A request for an asset that is not listed in Stock and does not yet have an Asset Code.
- **Allocation:** Store's issue of assets against a Request from a person or department.
- **Asset Movement:** The recorded history of where an asset has moved.
- **Store Return:** An issued Store asset brought back to Store.
- **Calibration:** Planned work for applicable assets; the exact checks still need clarification.

### Production records and states

- **RM Inward:** A record of the date and weight of Raw Material received in a Production Unit.
- **RM Rejection:** An entry made when Raw Material is rejected at a point in the production flow.
- **Work in Progress (WIP):** A Part produced at the end of a Setup that must pass through further Setups before it is finished and dispatchable.
- **Good Output:** Parts produced at a Setup that were not rejected.
- **Rejection:** A Part rejected during a Setup for a recorded reason.
- **Downtime:** Time when production has stopped for a reason during a production run.
- **Production Session:** A period of production during which its output, rejection, downtime and other entries are recorded together.
- **Pre Setting:** Preparatory steps before the actual Setting of a new Setup begins.
- **Setting:** The Machinist's or Programmer's work to prepare a Setup for production.
- **Setup Checklist:** Checks that must be completed before the Setting task is marked complete.
- **Quality Approval:** QC's approval after checking the Setup and its first pieces following Setting; this is the same factory check as First Piece Inspection.
- **20 Pcs Produced / Quality Approval of 20 Pcs:** Conventional-01 and Conventional-02 only: after Quality Approval the Machinist makes 20 pieces and Quality approves them, or sends the setup back for re-setting.
- **Machine Start:** The final start step after Quality Approval: assign a worker to the Machine and begin production.
- **First Piece Inspection:** The QC check and saved report on the first pieces after the Programmer or Machinist sets a new Setup; its approval is Quality Approval.
- **Hourly Quality Check:** QC's hourly check that Parts being produced are correct.
- **Setup Complete:** The state reached when a Part's work at one Setup is finished.
- **Item Complete:** The whole Part is complete after every Setup in its chosen Route is finished.
- **Rejection Register:** The Job Card-linked record of rejections from all stages, including Setups and separate Quality Control entries.
- **Part Readiness:** Having the information needed to plan a Part, including its Route, Cycle Time and Tooling.
- **Planning Control:** A sheet showing production or planning inconsistencies that need review, such as recorded output without the expected operator assignment and machine-start tasks.
- **Planner Action:** A situation-based change to the current production plan made by a Planner.
- **Machine Detail:** The view of one Machine's information.
- **Shop Floor Task:** A task shown to Shop Floor personnel for their production work.
- **Finished Goods:** The final Product after every Setup in its chosen Route option is complete.
- **Ready for Dispatch:** A Finished Good whose chosen Route's Setups are all complete.
- **Dispatch Approval:** The Planner's approval after checking that the Part is finished and ready to dispatch.

### Maintenance

- **Maintenance Request:** A repair or maintenance need reported by a person or department. A manager sends it to the relevant maintenance team, where it appears as a task to complete.
- **Maintenance Category:** The type of work needed: Electrical, Plumbing or Mechanical.
- **Maintenance Priority:** The urgency requested by the person who raises a Maintenance Request.
- **Breakdown:** A Machine fault requiring repair before the Machine can run again. Related stopped production is recorded as Downtime in the Production Session.

### Factory meaning versus current app coverage

- **Part** and **Product** are synonyms, including directly purchased items. The app's direct-purchase Product is consistent with this meaning.
- Directly purchased customer Parts are present for pricing, but MRMPL does not process their purchase, receipt or dispatch in this software. Its production Work Orders cover Production Units only.
- Factory **Work Orders** and **Job Cards** are separate for each department, including surface finishing and checking. The app's current Work Order entry is available only for its four named production units; no corresponding surface-finishing or checking Work Order entry was found in this pass.
- The app calls List/Package **Item Type**. Its **Product Type** and **Production Type** fields now match your meanings above.
- Factory **BOM** is the whole Design Dossier for every Part. The app's BOM lines mainly connect Package and Assembly components; List and directly purchased Part details sit in the wider Product design record.
- In factory practice, Design completes and confirms the **BOM** before the Quote. After a Customer PO arrives, Design checks the ordered Part against that BOM and handles any changes made while ordering. The app also completes Design before the Quote.
- In factory practice, each ordered Part receives its **Product UID** after the Customer PO, even when several Parts share one Enquiry. The app allocates a UID during pre-quote Design of an Enquiry line, before Customer PO entry.
- MRMPL uploads the Customer PO here to make the **PI**; the software's intended PO process ends there. The signed PI and later PO work stay outside this software. The current app also offers Mark Sent and Approve to release the order, without a signed-copy upload or signature check.
- In factory practice, the **Planner** gives Dispatch Approval. The app also permits an eligible Shop Floor employee to approve an eligible Job Card.
- In factory practice, **Item Complete** means the whole Part has completed its Route. The app uses Item Complete when closing the final Production Session of an individual Setup, then records Setup completion separately before the Job Card becomes dispatchable.
- The app's **Physical Asset** is the individually tracked unit described above; it is not a count of Store stock.
- The app's **Job Post** links a recruitment opening to an **Approved Post**, and HR confirms joining before the Candidate becomes an Employee. This matches the meanings above.
- The app requires all three interview rounds to be approved before Appointment. It generates the **Offer Letter** after the Candidate accepts and HR confirms joining terms; passing the rounds alone does not issue it.
- The app's official **Master Document List** shows released documents; unreleased first drafts appear separately as Pending Documents.
- The app's **Commercial Requote** reuses an existing Product and goes directly to Customer Parameter Costing when there is no technical change. The factory definition also specifies a repeat request from the same Customer.
- The app's **Price Revisions** flow stages and completes revised customer prices. The inspected flow does not show a separate action to send those prices to the Customer, which is part of the factory meaning above.
- The app's **Order Acceptance Planning** estimates dates and tests a proposed order before Purchase confirms it; approval does not create a PO or reserve capacity. You do not recognize its purpose in the factory process yet.
- **Planning Control** currently shows exception cases in the app. You questioned whether this sheet is still needed now that Shop Floor tasks run in sequence.
- The app uses **Vendor** for an external holder of an asset who does not receive a Store Purchase Order. Its factory meaning is still unknown.
- The app's **Store Classification** is its Asset Category → Asset Subcategory → Asset Name hierarchy for creating a Store Item Type. You do not recognize this as a factory term yet.
- The app's **Pricing Register** shows current prices, while earlier sent Quotes remain in quotation history.
- The Maintenance Manager confirms the requester's suggested **Maintenance Priority** and Category.

### Open meanings

The factory purposes of Order Acceptance Planning, Vendor and Store Classification remain open, as do the exact checks meant by Calibration. Differences between factory practice and current app behavior are listed above.
