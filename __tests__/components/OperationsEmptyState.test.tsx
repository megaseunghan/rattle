import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import CleaningScreen from '../../app/cleaning';
import RequestScreen from '../../app/mypage/requests';
import { PosScreen } from '../../app/pos';
import { kstDate } from '../../lib/work/dates';
let mockCleaning:any, mockRequests:any, mockSales:any;
const mockRead=jest.fn(), mockReview=jest.fn();
jest.mock('expo-router',()=>({router:{push:jest.fn(),back:jest.fn()},useFocusEffect:jest.fn(),useLocalSearchParams:()=>({})}));
jest.mock('../../lib/contexts/AuthContext',()=>({useAuth:()=>({store:{id:'s'},user:{id:'u'},currentRole:'admin'})}));
jest.mock('../../lib/hooks/useEmployees',()=>({useEmployees:()=>({employees:[],refetch:mockRead})}));
jest.mock('../../lib/hooks/useCleaningChecklist',()=>({useCleaningChecklist:()=>mockCleaning}));
jest.mock('../../lib/hooks/useRequestApprovals',()=>({useRequestApprovals:()=>mockRequests}));
jest.mock('../../lib/hooks/useManualSales',()=>({useManualSales:()=>mockSales}));
jest.mock('../../lib/hooks/useTossSync',()=>({useTossSync:()=>({loadTodaySales:mockRead,autoSyncRecent:mockRead})}));
jest.mock('../../lib/hooks/usePosAnalytics',()=>({usePosAnalytics:()=>({summaries:[],fetchSummariesByRange:mockRead})}));
jest.mock('../../lib/services/posAnalytics',()=>({getDailySummariesByRange:jest.fn(),getBusinessDayRange:(date:string)=>({from:`${date}T14:00:00Z`,to:`${date}T15:00:00Z`}),getAutoSyncRange:()=>({from:'2026-11-17T14:00:00Z',to:'2026-11-18T14:00:00Z'})}));
jest.mock('../../lib/services/stores',()=>({getStoreDetails:async()=>({toss_merchant_id:null})}));
jest.mock('../../lib/components/GlassBackdrop',()=>({GlassBackdrop:()=>null}));
jest.mock('react-native-safe-area-context',()=>({SafeAreaView:({children}:any)=>children,useSafeAreaInsets:()=>({top:0,bottom:0,left:0,right:0})}));
jest.mock('../../lib/icons/AppIcon',()=>({AppIcon:()=>null}));
jest.mock('../../lib/components/ui',()=>{const {Text}=require('react-native');return {Badge:({label}:any)=><Text>{label}</Text>,AppBar:({title}:any)=><Text>{title}</Text>,EmptyState:({title}:any)=><Text>{title}</Text>};});
beforeEach(()=>{
 jest.clearAllMocks();mockRead.mockResolvedValue(undefined);
 mockCleaning={items:[],logs:[],loading:false,error:null,itemsReady:true,checkingId:null,refetch:mockRead};
 mockRequests={scheduleRequests:[],loading:false,ready:true,error:null,actionError:null,totalPending:0,reviewingId:null,refetch:mockRead,reviewSchedule:mockReview};
 mockSales={sales:[],loading:false,ready:true,total:0,error:null,actionError:null,removingId:null,refetch:mockRead};
});
it('체크리스트 조회 오류를 항목 미등록으로 표시하지 않는다',()=>{
 mockCleaning={...mockCleaning,error:'조회 실패',itemsReady:false}; render(<CleaningScreen/>);
 expect(screen.getByText('조회 실패')).toBeTruthy();expect(screen.queryByText('등록된 체크리스트가 없어요')).toBeNull();
 fireEvent.press(screen.getByText('다시 시도'));expect(mockRead).toHaveBeenCalledTimes(1);
});
it('체크리스트를 정상 조회한 빈 상태만 미등록으로 표시한다',()=>{
 render(<CleaningScreen/>);expect(screen.getByText('등록된 체크리스트가 없어요')).toBeTruthy();
});
it('요청함 조회 실패는 요청 없음으로 표시하지 않는다',()=>{
 mockRequests={...mockRequests,error:'요청 조회 실패',ready:false,totalPending:null};render(<RequestScreen/>);
 expect(screen.getByText('요청 조회 실패')).toBeTruthy();expect(screen.queryByText('대기 중인 요청이 없어요')).toBeNull();
});
it('스케줄 변경 요청은 요청함에서 바로 승인하지 않고 근무표 편집의 신청 시트로 보낸다',()=>{
 const { router } = require('expo-router');
 mockRequests={...mockRequests,actionError:'처리 확인 필요',totalPending:1,scheduleRequests:[{id:'r',employee_name:'QA',days:[]}]};render(<RequestScreen/>);
 expect(screen.getByText('QA')).toBeTruthy();expect(screen.queryByRole('button',{name:'스케줄 변경 요청 승인'})).toBeNull();
 fireEvent.press(screen.getByText('근무표 편집에서 확인하기'));expect(router.push).toHaveBeenCalledWith('/schedule-edit?requests=1');
});
it('직접 입력 매출 조회 실패는 매출 없음·0원으로 표시하지 않는다',async()=>{
 mockSales={...mockSales,error:'매출 조회 실패',ready:false,total:null};render(<PosScreen/>);
 await waitFor(()=>expect(screen.getByText('매출을 불러오지 못했어요')).toBeTruthy());
 expect(screen.queryByText(/입력한 매출이 없어요/)).toBeNull();expect(screen.queryByText('0원')).toBeNull();
 expect(screen.queryByTestId('sales-calendar')).toBeNull();
});
it('직접 입력 매출 재조회 실패 때 이전 내역은 달력에 남기고 합계는 미확정으로 둔다',async()=>{
 const day=`${kstDate().slice(0,7)}-01`;
 mockSales={...mockSales,error:'매출 조회 실패',ready:false,total:null,sales:[{id:'sale',date:day,cash_amount:100,card_amount:0,discount_amount:0,memo:null}]};render(<PosScreen/>);
 await waitFor(()=>expect(screen.getByText('마지막으로 받은 내역이에요. 다시 불러와 확인해 주세요.')).toBeTruthy());
 expect(screen.getByText('매출을 불러오지 못했어요')).toBeTruthy();
 expect(screen.getByRole('button',{name:new RegExp(`${Number(day.slice(5,7))}월 1일.*매출 100원`)})).toBeTruthy();
});
